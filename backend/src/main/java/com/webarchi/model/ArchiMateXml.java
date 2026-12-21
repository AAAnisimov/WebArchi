package com.webarchi.model;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.w3c.dom.Attr;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NamedNodeMap;
import org.w3c.dom.Node;
import org.xml.sax.InputSource;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.OutputKeys;
import javax.xml.transform.Transformer;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * Imports and exports Archi (.archimate) XML files.
 *
 * The mapping is compatible with Archi 5.x/4.x models: the folder hierarchy is preserved
 * on import and export (legacy folder types are sanitized to values supported by Archi 5),
 * diagram objects, groups, notes, diagram references and Sketch views (sticky notes and
 * sketch actors) are preserved together with their nesting (stored as absolute coordinates
 * plus a parent link), diagram-only connections and bendpoints are preserved; embedded
 * images are imported from zipped .archimate archives and exported back as a zip archive;
 * unsupported sketch objects are skipped.
 * Concepts, documentation, properties and unknown Archi attributes ("archiAttrs") are kept
 * for round-tripping.
 */
public final class ArchiMateXml {

    public static final String NS = "http://www.archimatetool.com/archimate";
    private static final String XSI_NS = "http://www.w3.org/2001/XMLSchema-instance";
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final int DEFAULT_NODE_WIDTH = 160;
    private static final int DEFAULT_NODE_HEIGHT = 76;
    private static final int DEFAULT_NOTE_WIDTH = 140;
    private static final int DEFAULT_NOTE_HEIGHT = 70;
    private static final int DEFAULT_GROUP_WIDTH = 400;
    private static final int DEFAULT_GROUP_HEIGHT = 220;
    private static final int DEFAULT_REFERENCE_WIDTH = 120;
    private static final int DEFAULT_REFERENCE_HEIGHT = 60;
    private static final int MAX_WARNINGS = 100;

    private static final Map<String, String> ELEMENT_CLASS_TO_INTERNAL = new HashMap<>();
    private static final Map<String, String> INTERNAL_TO_ELEMENT_CLASS = new HashMap<>();
    private static final Map<String, String> REL_CLASS_TO_INTERNAL = new HashMap<>();
    private static final Map<String, String> INTERNAL_TO_REL_CLASS = new HashMap<>();

    private static final Set<String> ELEMENT_INTERNALS = Set.of(
            "resource", "capability", "valueStream", "courseOfAction",
            "businessActor", "businessRole", "businessCollaboration", "businessInterface",
            "businessProcess", "businessFunction", "businessInteraction", "businessEvent",
            "businessService", "businessObject", "contract", "representation", "product",
            "applicationComponent", "applicationCollaboration", "applicationInterface",
            "applicationFunction", "applicationInteraction", "applicationProcess",
            "applicationEvent", "applicationService", "dataObject",
            "node", "device", "systemSoftware", "technologyCollaboration", "technologyInterface",
            "technologyFunction", "technologyProcess", "technologyInteraction", "technologyEvent",
            "technologyService", "artifact", "network", "path",
            "equipment", "facility", "distributionNetwork", "material",
            "stakeholder", "driver", "assessment", "goal", "outcome", "principle",
            "requirement", "constraint", "meaning", "value",
            "workPackage", "deliverable", "implementationEvent", "plateau", "gap",
            "grouping", "location", "junction"
    );

    private static final Set<String> RELATIONSHIP_INTERNALS = Set.of(
            "association", "realization", "serving", "access", "influence",
            "triggering", "flow", "specialization", "aggregation", "composition", "assignment"
    );

    private static final Set<String> LEGACY_VIEW_CLASSES = Set.of("DiagramModel");

    private static final String[][] DEFAULT_FOLDERS = {
            {"strategy", "Strategy"},
            {"business", "Business"},
            {"application", "Application"},
            {"technology", "Technology"},
            {"motivation", "Motivation"},
            {"implementation_migration", "Implementation & Migration"},
            {"other", "Other"},
            {"relations", "Relations"},
            {"diagrams", "Views"}
    };

    private static final Set<String> ALWAYS_SKIP_ATTRS = Set.of(
            "id", "xsi:type", "archimateElement", "archimateRelationship", "relationship",
            "source", "target", "targetConnections"
    );

    /** FolderType literals supported by Archi 5.x (user folders are saved without a type). */
    private static final Set<String> VALID_FOLDER_TYPES = Set.of(
            "user", "strategy", "business", "application", "technology", "relations",
            "other", "diagrams", "motivation", "implementation_migration"
    );

    static {
        for (String internal : ELEMENT_INTERNALS) {
            String cls = internal.equals("network") ? "CommunicationNetwork" : capitalize(internal);
            registerElement(cls, internal);
        }
        // legacy class names handled by Archi's ConverterExtendedMetadata
        registerElement("BusinessActivity", "businessProcess");
        registerElement("AndJunction", "junction");
        registerElement("OrJunction", "junction");
        registerElement("CommunicationPath", "path");
        registerElement("Network", "network");
        registerElement("InfrastructureInterface", "technologyInterface");
        registerElement("InfrastructureFunction", "technologyFunction");
        registerElement("InfrastructureService", "technologyService");

        for (String internal : RELATIONSHIP_INTERNALS) {
            registerRelationship(capitalize(internal) + "Relationship", internal);
        }
        registerRelationship("UsedByRelationship", "serving");
        registerRelationship("RealisationRelationship", "realization");
        registerRelationship("SpecialisationRelationship", "specialization");
    }

    private ArchiMateXml() {
    }

    private static void registerElement(String cls, String internal) {
        ELEMENT_CLASS_TO_INTERNAL.put(cls, internal);
        INTERNAL_TO_ELEMENT_CLASS.putIfAbsent(internal, cls);
    }

    private static void registerRelationship(String cls, String internal) {
        REL_CLASS_TO_INTERNAL.put(cls, internal);
        INTERNAL_TO_REL_CLASS.putIfAbsent(internal, cls);
    }

    public record ParseResult(ObjectNode model, List<String> warnings) {
    }

    /**
     * Parses either a plain XML .archimate file or a zipped Archi archive (model.xml + images/...).
     */
    public static ParseResult parseFile(byte[] data, String fallbackName) {
        if (data == null || data.length == 0) {
            throw new IllegalArgumentException("Файл пуст");
        }
        if (isZip(data)) {
            return parseZip(data, fallbackName);
        }
        return parse(new String(data, StandardCharsets.UTF_8), fallbackName);
    }

    private static boolean isZip(byte[] data) {
        return data.length >= 4 && data[0] == 'P' && data[1] == 'K'
                && (data[2] == 3 || data[2] == 5 || data[2] == 7);
    }

    private static ParseResult parseZip(byte[] data, String fallbackName) {
        Map<String, byte[]> entries = new HashMap<>();
        String xml = null;
        long total = 0;
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(data))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.isDirectory()) {
                    continue;
                }
                String name = entry.getName().replace('\\', '/');
                if (name.startsWith("/") || name.contains("..")) {
                    continue;
                }
                byte[] bytes = zis.readAllBytes();
                total += bytes.length;
                if (total > 60_000_000) {
                    throw new IllegalArgumentException("Архив .archimate слишком большой");
                }
                entries.put(name, bytes);
                if (xml == null && (name.equals("model.xml") || name.endsWith(".xml"))) {
                    xml = new String(bytes, StandardCharsets.UTF_8);
                }
            }
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (IOException e) {
            throw new IllegalArgumentException("Некорректный архив .archimate: " + e.getMessage());
        }
        if (xml == null) {
            throw new IllegalArgumentException("В архиве .archimate не найден model.xml");
        }
        ParseResult result = parse(xml, fallbackName);
        ObjectNode model = result.model();
        List<String> warnings = new ArrayList<>(result.warnings());
        ObjectNode images = null;
        Set<String> missing = new HashSet<>();
        for (JsonNode view : model.path("views")) {
            for (JsonNode node : view.path("nodes")) {
                if (!"image".equals(node.path("kind").asText(""))) {
                    continue;
                }
                String path = node.path("imagePath").asText("");
                if (path.isEmpty() || missing.contains(path)) {
                    continue;
                }
                byte[] bytes = entries.get(path);
                if (bytes == null) {
                    missing.add(path);
                    warnings.add("Изображение «" + path + "» не найдено в архиве .archimate");
                    continue;
                }
                String mime = imageMime(path);
                if (mime == null) {
                    missing.add(path);
                    warnings.add("Формат изображения «" + path + "» не поддерживается");
                    continue;
                }
                if (images == null) {
                    images = MAPPER.createObjectNode();
                }
                ObjectNode image = images.putObject(path);
                image.put("dataUrl", "data:" + mime + ";base64," + Base64.getEncoder().encodeToString(bytes));
                image.put("name", path.substring(path.lastIndexOf('/') + 1));
                missing.add(path);
            }
        }
        if (images != null && !images.isEmpty()) {
            model.set("images", images);
        }
        return new ParseResult(model, warnings);
    }

    private static String imageMime(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        return null;
    }

    // ------------------------------------------------------------------ parsing

    private static final class Ctx {
        final ObjectNode meta;
        final Map<String, ObjectNode> folders = new LinkedHashMap<>();
        final Map<String, ObjectNode> elements = new LinkedHashMap<>();
        final Map<String, ObjectNode> rawRelationships = new LinkedHashMap<>();
        final List<ViewRef> viewElements = new ArrayList<>();
        final Set<String> usedIds = new HashSet<>();
        final List<String> warnings = new ArrayList<>();
        int warningCount = 0;

        Ctx(ObjectNode meta) {
            this.meta = meta;
        }

        String uniqueId(String raw) {
            String id = raw == null ? "" : raw.trim();
            if (id.isEmpty() || id.length() > 200 || usedIds.contains(id)) {
                id = UUID.randomUUID().toString();
            }
            usedIds.add(id);
            return id;
        }

        void warn(String message) {
            warningCount++;
            if (warnings.size() < MAX_WARNINGS) {
                warnings.add(message);
            }
        }
    }

    private static final class ViewCollector {
        final Map<String, ObjectNode> nodes = new LinkedHashMap<>();
        final List<RawConnection> connections = new ArrayList<>();
    }

    private record RawConnection(String id, String sourceId, String targetId, String relationshipId,
                                 ArrayNode bendpoints, ObjectNode extra,
                                 String lineColor, Integer lineWidth, String fontColor,
                                 Integer textAlignment) {
    }

    private record ViewRef(Element element, String folderId) {
    }

    public static ParseResult parse(String xml, String fallbackName) {
        if (xml == null || xml.isBlank()) {
            throw new IllegalArgumentException("Файл пуст");
        }
        Document doc;
        try {
            doc = newDocumentBuilder().parse(new InputSource(new StringReader(xml)));
        } catch (Exception e) {
            throw new IllegalArgumentException("Не удалось прочитать XML: " + e.getMessage());
        }
        Element root = doc.getDocumentElement();
        if (root == null || !"model".equals(localName(root.getNodeName()))) {
            throw new IllegalArgumentException("Это не файл модели Archi (.archimate): ожидается корневой элемент archimate:model");
        }

        ObjectNode meta = MAPPER.createObjectNode();
        String name = root.getAttribute("name");
        meta.put("name", name.isBlank() ? (fallbackName == null || fallbackName.isBlank() ? "Импортированная модель" : fallbackName) : name);
        String rootId = root.getAttribute("id");
        String metaId = rootId.isBlank() ? UUID.randomUUID().toString() : rootId;
        meta.put("id", metaId);
        String version = root.getAttribute("version");
        meta.put("version", version.isBlank() ? "5.0.2" : version);
        String purpose = childText(root, "purpose");
        if (purpose != null && !purpose.isEmpty()) {
            meta.put("documentation", purpose);
        }
        ArrayNode metaProps = parseProperties(root);
        if (metaProps != null) {
            meta.set("properties", metaProps);
        }

        Ctx ctx = new Ctx(meta);
        ctx.usedIds.add(metaId);
        collect(root, ctx, 0, null);

        ObjectNode model = MAPPER.createObjectNode();
        model.set("meta", meta);

        ObjectNode foldersNode = model.putObject("folders");
        for (Map.Entry<String, ObjectNode> entry : ctx.folders.entrySet()) {
            foldersNode.set(entry.getKey(), entry.getValue());
        }

        ObjectNode elementsNode = model.putObject("elements");
        for (Map.Entry<String, ObjectNode> entry : ctx.elements.entrySet()) {
            elementsNode.set(entry.getKey(), entry.getValue());
        }

        ObjectNode relationshipsNode = model.putObject("relationships");
        for (Map.Entry<String, ObjectNode> entry : ctx.rawRelationships.entrySet()) {
            ObjectNode raw = entry.getValue();
            String sourceId = raw.path("sourceId").asText("");
            String targetId = raw.path("targetId").asText("");
            if (!ctx.elements.containsKey(sourceId) || !ctx.elements.containsKey(targetId)) {
                ctx.warn("Связь «" + raw.path("name").asText("") + "» (" + entry.getKey() + ") пропущена: не найден исходный или целевой элемент");
                continue;
            }
            ObjectNode rel = MAPPER.createObjectNode();
            rel.put("id", entry.getKey());
            rel.put("type", raw.path("type").asText("association"));
            rel.put("name", raw.path("name").asText(""));
            rel.put("sourceId", sourceId);
            rel.put("targetId", targetId);
            copyIfPresent(raw, rel, "folderId");
            copyIfPresent(raw, rel, "documentation");
            copyIfPresent(raw, rel, "properties");
            copyIfPresent(raw, rel, "archiAttrs");
            relationshipsNode.set(entry.getKey(), rel);
        }

        ObjectNode viewsNode = model.putObject("views");
        for (ViewRef viewRef : ctx.viewElements) {
            parseView(viewRef.element(), viewRef.folderId(), ctx, viewsNode, relationshipsNode);
        }

        return new ParseResult(model, List.copyOf(ctx.warnings));
    }

    private static void collect(Element container, Ctx ctx, int depth, String parentFolderId) {
        if (depth > 128) {
            ctx.warn("Слишком глубокая структура папок — часть модели пропущена");
            return;
        }
        for (Element child : childElements(container)) {
            String tag = localName(child.getNodeName());
            if ("folder".equals(tag)) {
                String folderId = ctx.uniqueId(child.getAttribute("id"));
                ObjectNode folder = MAPPER.createObjectNode();
                folder.put("id", folderId);
                folder.put("name", child.getAttribute("name"));
                String type = sanitizeFolderType(child.getAttribute("type"));
                if (type != null) {
                    folder.put("type", type);
                }
                if (parentFolderId != null) {
                    folder.put("parentId", parentFolderId);
                }
                ctx.folders.put(folderId, folder);
                collect(child, ctx, depth + 1, folderId);
            } else if ("element".equals(tag)) {
                String cls = archiClass(child);
                if (cls == null) {
                    ctx.warn("Пропущен элемент из неподдерживаемого расширения: " + xsiTypeRaw(child));
                    continue;
                }
                if (isViewClass(cls)) {
                    ctx.viewElements.add(new ViewRef(child, parentFolderId));
                } else if (isRelationshipClass(cls)) {
                    parseRelationship(child, cls, ctx, parentFolderId);
                } else {
                    parseElement(child, cls, ctx, parentFolderId);
                }
            }
        }
    }

    private static boolean isViewClass(String cls) {
        return "ArchimateDiagramModel".equals(cls)
                || "SketchModel".equals(cls)
                || LEGACY_VIEW_CLASSES.contains(cls);
    }

    private static boolean isRelationshipClass(String cls) {
        return REL_CLASS_TO_INTERNAL.containsKey(cls) || cls.endsWith("Relationship");
    }

    private static void parseElement(Element child, String cls, Ctx ctx, String folderId) {
        String id = ctx.uniqueId(child.getAttribute("id"));
        String internal = ELEMENT_CLASS_TO_INTERNAL.get(cls);
        if (internal == null) {
            internal = lowerFirst(cls);
            ctx.warn("Неизвестный тип элемента archimate:" + cls + " импортирован как «" + internal + "»");
        }
        ObjectNode element = MAPPER.createObjectNode();
        element.put("id", id);
        element.put("type", internal);
        element.put("name", child.getAttribute("name"));
        if (folderId != null) {
            element.put("folderId", folderId);
        }
        String doc = childText(child, "documentation");
        if (doc != null && !doc.isEmpty()) {
            element.put("documentation", doc);
        }
        ArrayNode props = parseProperties(child);
        if (props != null) {
            element.set("properties", props);
        }
        ObjectNode extra = extraAttrs(child, Set.of("id", "name"));
        if (extra != null) {
            element.set("archiAttrs", extra);
        }
        ctx.elements.put(id, element);
    }

    private static void parseRelationship(Element child, String cls, Ctx ctx, String folderId) {
        String id = ctx.uniqueId(child.getAttribute("id"));
        String internal = REL_CLASS_TO_INTERNAL.get(cls);
        if (internal == null) {
            String base = cls.endsWith("Relationship") ? cls.substring(0, cls.length() - "Relationship".length()) : cls;
            internal = lowerFirst(base);
            ctx.warn("Неизвестный тип связи archimate:" + cls + " импортирован как «" + internal + "»");
        }
        ObjectNode rel = MAPPER.createObjectNode();
        rel.put("id", id);
        rel.put("type", internal);
        rel.put("name", child.getAttribute("name"));
        rel.put("sourceId", child.getAttribute("source"));
        rel.put("targetId", child.getAttribute("target"));
        if (folderId != null) {
            rel.put("folderId", folderId);
        }
        String doc = childText(child, "documentation");
        if (doc != null && !doc.isEmpty()) {
            rel.put("documentation", doc);
        }
        ArrayNode props = parseProperties(child);
        if (props != null) {
            rel.set("properties", props);
        }
        ObjectNode extra = extraAttrs(child, Set.of("id", "name", "source", "target"));
        if (extra != null) {
            rel.set("archiAttrs", extra);
        }
        ctx.rawRelationships.put(id, rel);
    }

    private static void parseView(Element viewEl, String folderId, Ctx ctx, ObjectNode viewsNode, ObjectNode relationshipsNode) {
        String id = ctx.uniqueId(viewEl.getAttribute("id"));
        boolean sketch = "SketchModel".equals(archiClass(viewEl));
        ViewCollector vc = new ViewCollector();
        for (Element child : childElements(viewEl)) {
            if ("child".equals(localName(child.getNodeName()))) {
                parseDiagramChild(child, 0, 0, vc, ctx, 0, null);
            }
        }

        ObjectNode view = MAPPER.createObjectNode();
        view.put("id", id);
        view.put("name", viewEl.getAttribute("name"));
        if (sketch) {
            view.put("kind", "sketch");
        }
        if (folderId != null) {
            view.put("folderId", folderId);
        }
        String viewpoint = viewEl.getAttribute("viewpoint");
        if (!viewpoint.isEmpty() && !sketch) {
            view.put("viewpoint", viewpoint);
        }
        String doc = childText(viewEl, "documentation");
        if (doc != null && !doc.isEmpty()) {
            view.put("documentation", doc);
        }
        ArrayNode props = parseProperties(viewEl);
        if (props != null) {
            view.set("properties", props);
        }
        ObjectNode extra = extraAttrs(viewEl, Set.of("id", "name", "viewpoint"));
        if (extra != null) {
            view.set("archiAttrs", extra);
        }

        ObjectNode nodesNode = view.putObject("nodes");
        for (Map.Entry<String, ObjectNode> entry : vc.nodes.entrySet()) {
            nodesNode.set(entry.getKey(), entry.getValue());
        }

        ObjectNode edgesNode = view.putObject("edges");
        for (RawConnection rc : vc.connections) {
            if (!vc.nodes.containsKey(rc.sourceId) || !vc.nodes.containsKey(rc.targetId)) {
                ctx.warn("Связь на диаграмме «" + view.path("name").asText("") + "» пропущена: не найден объект диаграммы");
                continue;
            }
            boolean hasRelationship = rc.relationshipId != null && !rc.relationshipId.isEmpty();
            if (hasRelationship && !relationshipsNode.has(rc.relationshipId)) {
                ctx.warn("Связь на диаграмме «" + view.path("name").asText("") + "» пропущена: связь модели не найдена");
                continue;
            }
            String edgeId = ctx.uniqueId(rc.id);
            ObjectNode edge = MAPPER.createObjectNode();
            edge.put("id", edgeId);
            if (hasRelationship) {
                edge.put("relationshipId", rc.relationshipId);
            }
            edge.put("sourceNodeId", rc.sourceId);
            edge.put("targetNodeId", rc.targetId);
            if (rc.lineColor != null && !rc.lineColor.isEmpty()) {
                edge.put("lineColor", rc.lineColor);
            }
            if (rc.lineWidth != null) {
                edge.put("lineWidth", rc.lineWidth);
            }
            if (rc.fontColor != null && !rc.fontColor.isEmpty()) {
                edge.put("fontColor", rc.fontColor);
            }
            if (rc.textAlignment != null) {
                edge.put("textAlignment", rc.textAlignment);
            }
            if (rc.bendpoints != null && !rc.bendpoints.isEmpty()) {
                ObjectNode sourceNode = vc.nodes.get(rc.sourceId);
                ObjectNode targetNode = vc.nodes.get(rc.targetId);
                edge.set("bendpoints", bendpointsToAbsolute(rc.bendpoints, sourceNode, targetNode));
                edge.set("archiBendpoints", rc.bendpoints.deepCopy());
            }
            if (rc.extra != null) {
                edge.set("archiAttrs", rc.extra);
            }
            edgesNode.set(edgeId, edge);
        }

        viewsNode.set(id, view);
    }

    private static void parseDiagramChild(Element child, int offsetX, int offsetY,
                                          ViewCollector vc, Ctx ctx, int depth, String parentNodeId) {
        if (depth > 32) {
            ctx.warn("Слишком глубокая вложенность групп на диаграмме — часть объектов пропущена");
            return;
        }
        String cls = archiClass(child);
        if (cls == null) {
            ctx.warn("Пропущен объект диаграммы из неподдерживаемого расширения: " + xsiTypeRaw(child));
            return;
        }
        switch (cls) {
            case "DiagramObject", "DiagramModelArchimateObject" ->
                    parseDiagramNode(child, offsetX, offsetY, vc, ctx, depth, parentNodeId);
            case "Group", "DiagramModelGroup" ->
                    parseGroup(child, offsetX, offsetY, vc, ctx, depth, parentNodeId);
            case "Note", "DiagramModelNote" ->
                    parseNote(child, offsetX, offsetY, vc, ctx, parentNodeId);
            case "DiagramModelReference" ->
                    parseReference(child, offsetX, offsetY, vc, ctx, parentNodeId);
            case "SketchModelSticky" ->
                    parseSticky(child, offsetX, offsetY, vc, ctx, depth, parentNodeId);
            case "SketchModelActor" ->
                    parseSketchActor(child, offsetX, offsetY, vc, ctx, parentNodeId);
            case "DiagramModelImage", "SketchModelImage" ->
                    parseImage(child, offsetX, offsetY, vc, ctx, parentNodeId);
            default -> ctx.warn("Пропущен объект диаграммы типа archimate:" + cls);
        }
    }

    private static void parseDiagramNode(Element child, int offsetX, int offsetY, ViewCollector vc, Ctx ctx,
                                         int depth, String parentNodeId) {
        String rawId = child.getAttribute("id");
        String elementRef = child.getAttribute("archimateElement");
        if (elementRef.isEmpty()) {
            elementRef = child.getAttribute("element");
        }
        if (elementRef.isEmpty() || !ctx.elements.containsKey(elementRef)) {
            ctx.warn("Объект диаграммы " + rawId + " пропущен: соответствующий элемент модели не найден");
            return;
        }
        String nodeId = ctx.uniqueId(rawId);
        int[] bounds = readBounds(child);
        int width = bounds[2] > 0 ? bounds[2] : DEFAULT_NODE_WIDTH;
        int height = bounds[3] > 0 ? bounds[3] : DEFAULT_NODE_HEIGHT;

        ObjectNode node = MAPPER.createObjectNode();
        node.put("id", nodeId);
        node.put("elementId", elementRef);
        node.put("x", offsetX + bounds[0]);
        node.put("y", offsetY + bounds[1]);
        node.put("w", width);
        node.put("h", height);
        if (parentNodeId != null) {
            node.put("parentId", parentNodeId);
        }
        addStyleAndAttrs(child, node, Set.of("id", "archimateElement", "element", "fillColor", "lineColor", "targetConnections"));
        vc.nodes.put(nodeId, node);

        parseNodeConnections(child, nodeId, vc, ctx);
        // In Archi, a DiagramObject can contain nested objects (e.g. components inside a node).
        // Their bounds are relative to the parent object; flatten them with an absolute offset.
        for (Element gc : childElements(child)) {
            if ("child".equals(localName(gc.getNodeName()))) {
                parseDiagramChild(gc, offsetX + bounds[0], offsetY + bounds[1], vc, ctx, depth + 1, nodeId);
            }
        }
    }

    private static void parseGroup(Element child, int offsetX, int offsetY, ViewCollector vc, Ctx ctx,
                                   int depth, String parentNodeId) {
        String nodeId = ctx.uniqueId(child.getAttribute("id"));
        int[] bounds = readBounds(child);
        int width = bounds[2] > 0 ? bounds[2] : DEFAULT_GROUP_WIDTH;
        int height = bounds[3] > 0 ? bounds[3] : DEFAULT_GROUP_HEIGHT;
        ObjectNode node = MAPPER.createObjectNode();
        node.put("id", nodeId);
        node.put("kind", "group");
        node.put("name", child.getAttribute("name"));
        node.put("x", offsetX + bounds[0]);
        node.put("y", offsetY + bounds[1]);
        node.put("w", width);
        node.put("h", height);
        if (parentNodeId != null) {
            node.put("parentId", parentNodeId);
        }
        addStyleAndAttrs(child, node, Set.of("id", "name", "fillColor", "lineColor", "targetConnections"));
        vc.nodes.put(nodeId, node);
        parseNodeConnections(child, nodeId, vc, ctx);
        for (Element gc : childElements(child)) {
            if ("child".equals(localName(gc.getNodeName()))) {
                parseDiagramChild(gc, offsetX + bounds[0], offsetY + bounds[1], vc, ctx, depth + 1, nodeId);
            }
        }
    }

    private static void parseNote(Element child, int offsetX, int offsetY, ViewCollector vc, Ctx ctx,
                                  String parentNodeId) {
        String nodeId = ctx.uniqueId(child.getAttribute("id"));
        int[] bounds = readBounds(child);
        int width = bounds[2] > 0 ? bounds[2] : DEFAULT_NOTE_WIDTH;
        int height = bounds[3] > 0 ? bounds[3] : DEFAULT_NOTE_HEIGHT;
        ObjectNode node = MAPPER.createObjectNode();
        node.put("id", nodeId);
        node.put("kind", "note");
        String content = childText(child, "content");
        node.put("text", content == null ? "" : content);
        node.put("x", offsetX + bounds[0]);
        node.put("y", offsetY + bounds[1]);
        node.put("w", width);
        node.put("h", height);
        if (parentNodeId != null) {
            node.put("parentId", parentNodeId);
        }
        addStyleAndAttrs(child, node, Set.of("id", "fillColor", "lineColor", "targetConnections"));
        vc.nodes.put(nodeId, node);
        parseNodeConnections(child, nodeId, vc, ctx);
    }

    private static void parseReference(Element child, int offsetX, int offsetY, ViewCollector vc, Ctx ctx,
                                       String parentNodeId) {
        String nodeId = ctx.uniqueId(child.getAttribute("id"));
        int[] bounds = readBounds(child);
        int width = bounds[2] > 0 ? bounds[2] : DEFAULT_REFERENCE_WIDTH;
        int height = bounds[3] > 0 ? bounds[3] : DEFAULT_REFERENCE_HEIGHT;
        ObjectNode node = MAPPER.createObjectNode();
        node.put("id", nodeId);
        node.put("kind", "reference");
        String referenced = child.getAttribute("model");
        if (!referenced.isEmpty()) {
            node.put("referencedViewId", referenced);
        }
        node.put("x", offsetX + bounds[0]);
        node.put("y", offsetY + bounds[1]);
        node.put("w", width);
        node.put("h", height);
        if (parentNodeId != null) {
            node.put("parentId", parentNodeId);
        }
        addStyleAndAttrs(child, node, Set.of("id", "model", "fillColor", "lineColor", "targetConnections"));
        vc.nodes.put(nodeId, node);
        parseNodeConnections(child, nodeId, vc, ctx);
    }

    private static void parseImage(Element child, int offsetX, int offsetY, ViewCollector vc, Ctx ctx,
                                   String parentNodeId) {
        String nodeId = ctx.uniqueId(child.getAttribute("id"));
        int[] bounds = readBounds(child);
        int width = bounds[2] > 0 ? bounds[2] : 160;
        int height = bounds[3] > 0 ? bounds[3] : 100;
        ObjectNode node = MAPPER.createObjectNode();
        node.put("id", nodeId);
        node.put("kind", "image");
        node.put("imagePath", child.getAttribute("imagePath"));
        node.put("x", offsetX + bounds[0]);
        node.put("y", offsetY + bounds[1]);
        node.put("w", width);
        node.put("h", height);
        if (parentNodeId != null) {
            node.put("parentId", parentNodeId);
        }
        addStyleAndAttrs(child, node, Set.of("id", "imagePath", "fillColor", "lineColor", "targetConnections"));
        vc.nodes.put(nodeId, node);
    }

    private static void parseSticky(Element child, int offsetX, int offsetY, ViewCollector vc, Ctx ctx,
                                   int depth, String parentNodeId) {
        String nodeId = ctx.uniqueId(child.getAttribute("id"));
        int[] bounds = readBounds(child);
        int width = bounds[2] > 0 ? bounds[2] : 180;
        int height = bounds[3] > 0 ? bounds[3] : 100;
        ObjectNode node = MAPPER.createObjectNode();
        node.put("id", nodeId);
        node.put("kind", "sticky");
        String content = childText(child, "content");
        node.put("text", content == null ? "" : content);
        node.put("x", offsetX + bounds[0]);
        node.put("y", offsetY + bounds[1]);
        node.put("w", width);
        node.put("h", height);
        if (parentNodeId != null) {
            node.put("parentId", parentNodeId);
        }
        addStyleAndAttrs(child, node, Set.of("id", "fillColor", "lineColor", "targetConnections"));
        vc.nodes.put(nodeId, node);
        parseNodeConnections(child, nodeId, vc, ctx);
        for (Element gc : childElements(child)) {
            if ("child".equals(localName(gc.getNodeName()))) {
                parseDiagramChild(gc, offsetX + bounds[0], offsetY + bounds[1], vc, ctx, depth + 1, nodeId);
            }
        }
    }

    private static void parseSketchActor(Element child, int offsetX, int offsetY, ViewCollector vc, Ctx ctx,
                                         String parentNodeId) {
        String nodeId = ctx.uniqueId(child.getAttribute("id"));
        int[] bounds = readBounds(child);
        int width = bounds[2] > 0 ? bounds[2] : 80;
        int height = bounds[3] > 0 ? bounds[3] : 120;
        ObjectNode node = MAPPER.createObjectNode();
        node.put("id", nodeId);
        node.put("kind", "sketchActor");
        node.put("name", child.getAttribute("name"));
        node.put("x", offsetX + bounds[0]);
        node.put("y", offsetY + bounds[1]);
        node.put("w", width);
        node.put("h", height);
        if (parentNodeId != null) {
            node.put("parentId", parentNodeId);
        }
        addStyleAndAttrs(child, node, Set.of("id", "name", "fillColor", "lineColor", "targetConnections"));
        vc.nodes.put(nodeId, node);
        parseNodeConnections(child, nodeId, vc, ctx);
    }

    private static void addStyleAndAttrs(Element child, ObjectNode node, Set<String> skip) {
        String fill = child.getAttribute("fillColor");
        if (!fill.isEmpty()) {
            node.put("fillColor", fill);
        }
        String line = child.getAttribute("lineColor");
        if (!line.isEmpty()) {
            node.put("lineColor", line);
        }
        String fontColor = child.getAttribute("fontColor");
        if (!fontColor.isEmpty()) {
            node.put("fontColor", fontColor);
        }
        if (child.hasAttribute("lineWidth")) {
            node.put("lineWidth", parseIntAttr(child, "lineWidth", 1));
        }
        if (child.hasAttribute("alpha")) {
            node.put("alpha", parseIntAttr(child, "alpha", 255));
        }
        Set<String> extraSkip = new HashSet<>(skip);
        extraSkip.add("fontColor");
        extraSkip.add("lineWidth");
        extraSkip.add("alpha");
        if (child.hasAttribute("textAlignment")) {
            int alignment = parseIntAttr(child, "textAlignment", 2);
            if (alignment == 1 || alignment == 2 || alignment == 4) {
                node.put("textAlignment", alignment);
                extraSkip.add("textAlignment");
            }
        }
        ObjectNode extra = extraAttrs(child, extraSkip);
        if (extra != null) {
            node.set("archiAttrs", extra);
        }
    }

    private static void parseNodeConnections(Element child, String nodeId, ViewCollector vc, Ctx ctx) {
        for (Element cc : childElements(child)) {
            if ("sourceConnection".equals(localName(cc.getNodeName()))) {
                parseConnection(cc, nodeId, vc, ctx);
            }
        }
    }

    private static void parseConnection(Element cc, String parentNodeId, ViewCollector vc, Ctx ctx) {
        String cls = archiClass(cc);
        if (cls == null) {
            ctx.warn("Связь на диаграмме из неподдерживаемого расширения пропущена");
            return;
        }
        String connId = cc.getAttribute("id");
        String source = cc.getAttribute("source");
        if (source.isEmpty()) {
            source = parentNodeId;
        }
        String target = cc.getAttribute("target");
        String relRef = cc.getAttribute("archimateRelationship");
        if (relRef.isEmpty()) {
            relRef = cc.getAttribute("relationship");
        }
        ArrayNode bendpoints = MAPPER.createArrayNode();
        for (Element bp : childElements(cc)) {
            if ("bendpoint".equals(localName(bp.getNodeName()))) {
                ObjectNode point = bendpoints.addObject();
                point.put("startX", parseNumberAttr(bp, "startX"));
                point.put("startY", parseNumberAttr(bp, "startY"));
                point.put("endX", parseNumberAttr(bp, "endX"));
                point.put("endY", parseNumberAttr(bp, "endY"));
            }
        }
        String lineColor = cc.getAttribute("lineColor");
        String fontColor = cc.getAttribute("fontColor");
        Integer lineWidth = cc.hasAttribute("lineWidth") ? parseIntAttr(cc, "lineWidth", 1) : null;
        int alignmentValue = parseIntAttr(cc, "textAlignment", 2);
        Integer textAlignment = cc.hasAttribute("textAlignment")
                && (alignmentValue == 1 || alignmentValue == 2 || alignmentValue == 4) ? alignmentValue : null;
        ObjectNode extra = extraAttrs(cc, Set.of("id", "source", "target", "archimateRelationship", "relationship",
                "lineColor", "lineWidth", "fontColor", "textAlignment"));
        vc.connections.add(new RawConnection(connId, source, target, relRef, bendpoints, extra,
                lineColor, lineWidth, fontColor, textAlignment));
    }

    // ------------------------------------------------------------------ writing

    /**
     * Exports either plain XML (no embedded images) or a zipped Archi archive containing
     * model.xml and referenced images.
     */
    public static byte[] writeFile(JsonNode sourceModel) {
        ObjectNode model = ModelOps.normalize(sourceModel, "Model");
        byte[] xml = write(model);
        JsonNode images = model.path("images");
        if (!images.isObject() || images.isEmpty()) {
            return xml;
        }
        Set<String> usedPaths = new LinkedHashSet<>();
        for (JsonNode view : model.path("views")) {
            for (JsonNode node : view.path("nodes")) {
                if ("image".equals(node.path("kind").asText(""))) {
                    String path = node.path("imagePath").asText("");
                    if (!path.isEmpty() && !path.contains("..") && path.startsWith("images/")
                            && images.path(path).isObject()) {
                        usedPaths.add(path);
                    }
                }
            }
        }
        if (usedPaths.isEmpty()) {
            return xml;
        }
        Map<String, byte[]> imageBytes = new LinkedHashMap<>();
        for (String path : usedPaths) {
            String dataUrl = images.path(path).path("dataUrl").asText("");
            int comma = dataUrl.indexOf(',');
            if (comma < 0 || !dataUrl.startsWith("data:image/")) {
                continue;
            }
            try {
                imageBytes.put(path, Base64.getDecoder().decode(dataUrl.substring(comma + 1)));
            } catch (IllegalArgumentException ignored) {
                // skip malformed image data
            }
        }
        if (imageBytes.isEmpty()) {
            return xml;
        }
        try {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            try (ZipOutputStream zos = new ZipOutputStream(buffer)) {
                zos.putNextEntry(new ZipEntry("model.xml"));
                zos.write(xml);
                zos.closeEntry();
                for (Map.Entry<String, byte[]> image : imageBytes.entrySet()) {
                    zos.putNextEntry(new ZipEntry(image.getKey()));
                    zos.write(image.getValue());
                    zos.closeEntry();
                }
            }
            return buffer.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("Не удалось сформировать архив .archimate", e);
        }
    }

    public static byte[] write(JsonNode sourceModel) {
        ObjectNode model = ModelOps.normalize(sourceModel, "Model");
        JsonNode meta = model.path("meta");
        Document doc;
        try {
            doc = newDocumentBuilder().newDocument();
        } catch (Exception e) {
            throw new IllegalStateException("Не удалось создать XML-документ", e);
        }
        Element root = doc.createElement("archimate:model");
        root.setAttribute("xmlns:xsi", XSI_NS);
        root.setAttribute("xmlns:archimate", NS);
        root.setAttribute("name", text(meta, "name", "Model"));
        root.setAttribute("id", nonEmpty(text(meta, "id", ""), UUID.randomUUID().toString()));
        root.setAttribute("version", archiVersion(text(meta, "version", "")));
        doc.appendChild(root);

        Map<String, Element> folderEls = new LinkedHashMap<>();
        Map<String, String> folderIdByType = new HashMap<>();
        JsonNode modelFolders = model.path("folders");
        if (!modelFolders.isObject() || modelFolders.isEmpty()) {
            // Legacy/plain model without folder metadata: recreate the standard Archi folders.
            for (String[] spec : DEFAULT_FOLDERS) {
                String folderId = UUID.randomUUID().toString();
                Element folder = createFolderElement(doc, folderId, spec[1], spec[0]);
                root.appendChild(folder);
                folderEls.put(folderId, folder);
                folderIdByType.put(spec[0], folderId);
            }
        } else {
            for (Iterator<Map.Entry<String, JsonNode>> it = modelFolders.fields(); it.hasNext(); ) {
                Map.Entry<String, JsonNode> entry = it.next();
                if (!entry.getValue().isObject()) {
                    continue;
                }
                ensureFolderElement(doc, root, modelFolders, entry.getKey(), folderEls, new HashSet<>(), folderIdByType);
            }
        }

        Set<String> exportedElementIds = new LinkedHashSet<>();
        JsonNode elements = model.path("elements");
        for (Iterator<Map.Entry<String, JsonNode>> it = elements.fields(); it.hasNext(); ) {
            Map.Entry<String, JsonNode> entry = it.next();
            String id = entry.getKey();
            JsonNode e = entry.getValue();
            String internal = e.path("type").asText("");
            Element el = doc.createElement("element");
            el.setAttribute("xsi:type", "archimate:" + elementClass(internal));
            el.setAttribute("id", id);
            el.setAttribute("name", e.path("name").asText(""));
            applyArchiAttrs(el, e.path("archiAttrs"), Set.of("name"));
            addTextChildren(doc, el, e);
            folderForEntity(doc, root, e.path("folderId").asText(""), folderTypeForElement(internal),
                    folderEls, folderIdByType).appendChild(el);
            exportedElementIds.add(id);
        }

        Set<String> exportedRelationshipIds = new LinkedHashSet<>();
        JsonNode relationships = model.path("relationships");
        for (Iterator<Map.Entry<String, JsonNode>> it = relationships.fields(); it.hasNext(); ) {
            Map.Entry<String, JsonNode> entry = it.next();
            String id = entry.getKey();
            JsonNode r = entry.getValue();
            String sourceId = r.path("sourceId").asText("");
            String targetId = r.path("targetId").asText("");
            if (!exportedElementIds.contains(sourceId) || !exportedElementIds.contains(targetId)) {
                continue;
            }
            Element rel = doc.createElement("element");
            rel.setAttribute("xsi:type", "archimate:" + relationshipClass(r.path("type").asText("association")));
            rel.setAttribute("id", id);
            String name = r.path("name").asText("");
            if (!name.isEmpty()) {
                rel.setAttribute("name", name);
            }
            rel.setAttribute("source", sourceId);
            rel.setAttribute("target", targetId);
            applyArchiAttrs(rel, r.path("archiAttrs"), Set.of("name", "source", "target"));
            addTextChildren(doc, rel, r);
            folderForEntity(doc, root, r.path("folderId").asText(""), "relations",
                    folderEls, folderIdByType).appendChild(rel);
            exportedRelationshipIds.add(id);
        }

        JsonNode views = model.path("views");
        for (Iterator<Map.Entry<String, JsonNode>> it = views.fields(); it.hasNext(); ) {
            Map.Entry<String, JsonNode> entry = it.next();
            String viewId = entry.getKey();
            JsonNode view = entry.getValue();
            boolean sketchView = "sketch".equals(view.path("kind").asText(""));
            Element viewEl = doc.createElement("element");
            viewEl.setAttribute("xsi:type", sketchView ? "archimate:SketchModel" : "archimate:ArchimateDiagramModel");
            viewEl.setAttribute("id", viewId);
            viewEl.setAttribute("name", view.path("name").asText(""));
            String viewpoint = view.path("viewpoint").asText("");
            if (!viewpoint.isEmpty() && !sketchView) {
                viewEl.setAttribute("viewpoint", viewpoint);
            }
            applyArchiAttrs(viewEl, view.path("archiAttrs"), Set.of("name", "viewpoint"));
            addTextChildren(doc, viewEl, view);

            Map<String, Element> nodeEls = new LinkedHashMap<>();
            Set<String> exportedNodeIds = new LinkedHashSet<>();
            JsonNode nodes = view.path("nodes");
            // Determine nesting: groups and element diagram objects may contain children.
            Map<String, List<String>> childrenByParent = new LinkedHashMap<>();
            Set<String> rootNodeIds = new LinkedHashSet<>();
            for (Iterator<Map.Entry<String, JsonNode>> nit = nodes.fields(); nit.hasNext(); ) {
                Map.Entry<String, JsonNode> nEntry = nit.next();
                String nodeId = nEntry.getKey();
                JsonNode node = nEntry.getValue();
                if (!isExportableNode(node, exportedElementIds, views)) {
                    continue;
                }
                String parentId = node.path("parentId").asText("");
                JsonNode parentNode = parentId.isEmpty() ? null : nodes.get(parentId);
                if (parentNode != null && isContainerKind(parentNode)) {
                    childrenByParent.computeIfAbsent(parentId, k -> new ArrayList<>()).add(nodeId);
                } else {
                    rootNodeIds.add(nodeId);
                }
            }
            Set<String> visitedNodes = new HashSet<>();
            for (String rootId : rootNodeIds) {
                buildDiagramObject(doc, viewEl, rootId, nodes, childrenByParent, exportedElementIds, views,
                        nodeEls, exportedNodeIds, visitedNodes, 0, 0, false, 0);
            }
            // Nodes not reached because of a broken/cyclic parent reference are exported at top level.
            for (Iterator<Map.Entry<String, JsonNode>> nit = nodes.fields(); nit.hasNext(); ) {
                Map.Entry<String, JsonNode> nEntry = nit.next();
                String nodeId = nEntry.getKey();
                if (!visitedNodes.contains(nodeId) && isExportableNode(nEntry.getValue(), exportedElementIds, views)) {
                    buildDiagramObject(doc, viewEl, nodeId, nodes, childrenByParent, exportedElementIds, views,
                            nodeEls, exportedNodeIds, visitedNodes, 0, 0, false, 0);
                }
            }

            Map<String, List<String>> targetConnections = new LinkedHashMap<>();
            Set<String> usedEdgeIds = new HashSet<>();
            JsonNode edges = view.path("edges");
            for (Iterator<Map.Entry<String, JsonNode>> eit = edges.fields(); eit.hasNext(); ) {
                Map.Entry<String, JsonNode> eEntry = eit.next();
                String edgeId = eEntry.getKey();
                JsonNode edge = eEntry.getValue();
                String relationshipId = edge.path("relationshipId").asText("");
                boolean hasRelationship = !relationshipId.isEmpty();
                String sourceNodeId = edge.path("sourceNodeId").asText("");
                String targetNodeId = edge.path("targetNodeId").asText("");
                if ((hasRelationship && !exportedRelationshipIds.contains(relationshipId))
                        || !exportedNodeIds.contains(sourceNodeId)
                        || !exportedNodeIds.contains(targetNodeId)) {
                    continue;
                }
                if (edgeId.isEmpty() || !usedEdgeIds.add(edgeId)) {
                    edgeId = UUID.randomUUID().toString();
                    usedEdgeIds.add(edgeId);
                }
                Element conn = doc.createElement("sourceConnection");
                conn.setAttribute("xsi:type", "archimate:Connection");
                conn.setAttribute("id", edgeId);
                conn.setAttribute("source", sourceNodeId);
                conn.setAttribute("target", targetNodeId);
                if (hasRelationship) {
                    conn.setAttribute("archimateRelationship", relationshipId);
                }
                Set<String> connSkip = new HashSet<>(Set.of("source", "target", "archimateRelationship"));
                String edgeLineColor = edge.path("lineColor").asText("");
                if (!edgeLineColor.isEmpty()) {
                    conn.setAttribute("lineColor", edgeLineColor);
                    connSkip.add("lineColor");
                }
                if (edge.has("lineWidth") && !edge.path("lineWidth").isNull()) {
                    conn.setAttribute("lineWidth", intText(edge.path("lineWidth"), 1));
                    connSkip.add("lineWidth");
                }
                String edgeFontColor = edge.path("fontColor").asText("");
                if (!edgeFontColor.isEmpty()) {
                    conn.setAttribute("fontColor", edgeFontColor);
                    connSkip.add("fontColor");
                }
                if (hasFontOverride(edge)) {
                    conn.setAttribute("font", buildFontAttr(edge, edge.path("archiAttrs").path("font").asText("")));
                    connSkip.add("font");
                }
                if (edge.has("textAlignment") && !edge.path("textAlignment").isNull()) {
                    conn.setAttribute("textAlignment", intText(edge.path("textAlignment"), 2));
                    connSkip.add("textAlignment");
                }
                applyArchiAttrs(conn, edge.path("archiAttrs"), connSkip);
                List<int[]> segments = computeBendpointSegments(edge, nodes.path(sourceNodeId), nodes.path(targetNodeId));
                for (int[] seg : segments) {
                    Element bendpoint = doc.createElement("bendpoint");
                    bendpoint.setAttribute("startX", Integer.toString(seg[0]));
                    bendpoint.setAttribute("startY", Integer.toString(seg[1]));
                    bendpoint.setAttribute("endX", Integer.toString(seg[2]));
                    bendpoint.setAttribute("endY", Integer.toString(seg[3]));
                    conn.appendChild(bendpoint);
                }
                nodeEls.get(sourceNodeId).appendChild(conn);
                targetConnections.computeIfAbsent(targetNodeId, k -> new ArrayList<>()).add(edgeId);
            }
            for (Map.Entry<String, List<String>> tc : targetConnections.entrySet()) {
                Element nodeEl = nodeEls.get(tc.getKey());
                if (nodeEl != null) {
                    nodeEl.setAttribute("targetConnections", String.join(" ", tc.getValue()));
                }
            }
            folderForEntity(doc, root, view.path("folderId").asText(""), "diagrams",
                    folderEls, folderIdByType).appendChild(viewEl);
        }

        ArrayNode rootProps = toArray(meta.path("properties"));
        if (rootProps != null) {
            addProperties(doc, root, rootProps);
        }
        String purpose = meta.path("documentation").asText("");
        if (!purpose.isEmpty()) {
            Element purposeEl = doc.createElement("purpose");
            purposeEl.setTextContent(purpose);
            root.appendChild(purposeEl);
        }

        try {
            TransformerFactory tf = TransformerFactory.newInstance();
            tf.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            Transformer transformer = tf.newTransformer();
            transformer.setOutputProperty(OutputKeys.ENCODING, "UTF-8");
            transformer.setOutputProperty(OutputKeys.INDENT, "yes");
            transformer.setOutputProperty("{http://xml.apache.org/xslt}indent-amount", "2");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            transformer.transform(new DOMSource(doc), new StreamResult(out));
            return out.toByteArray();
        } catch (Exception e) {
            throw new IllegalStateException("Не удалось сериализовать модель Archi", e);
        }
    }

    // ------------------------------------------------------------------ helpers

    private static DocumentBuilder newDocumentBuilder() throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
        factory.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false);
        factory.setXIncludeAware(false);
        factory.setExpandEntityReferences(false);
        return factory.newDocumentBuilder();
    }

    private static List<Element> childElements(Element parent) {
        List<Element> out = new ArrayList<>();
        for (Node n = parent.getFirstChild(); n != null; n = n.getNextSibling()) {
            if (n instanceof Element e) {
                out.add(e);
            }
        }
        return out;
    }

    private static String childText(Element parent, String name) {
        for (Element child : childElements(parent)) {
            if (name.equals(localName(child.getNodeName()))) {
                return child.getTextContent();
            }
        }
        return null;
    }

    private static String localName(String qname) {
        int i = qname.indexOf(':');
        return i >= 0 ? qname.substring(i + 1) : qname;
    }

    private static String xsiTypeRaw(Element e) {
        String value = e.getAttributeNS(XSI_NS, "type");
        if (value == null || value.isEmpty()) {
            value = e.getAttribute("xsi:type");
        }
        return value == null ? "" : value;
    }

    /**
     * @return Archi class name (e.g. "BusinessActor") or null for unsupported extensions (canvas:, etc.)
     */
    private static String archiClass(Element e) {
        String raw = xsiTypeRaw(e);
        if (raw.isEmpty()) {
            return null;
        }
        int colon = raw.indexOf(':');
        if (colon >= 0) {
            String prefix = raw.substring(0, colon);
            if ("archimate".equals(prefix)) {
                return raw.substring(colon + 1);
            }
            if ("canvas".equals(prefix)) {
                return switch (raw.substring(colon + 1)) {
                    case "CanvasModel" -> "SketchModel";
                    case "CanvasModelImage" -> "DiagramModelImage";
                    default -> null;
                };
            }
            return null;
        }
        return raw;
    }

    private static ArrayNode parseProperties(Element parent) {
        ArrayNode properties = null;
        for (Element child : childElements(parent)) {
            if ("property".equals(localName(child.getNodeName()))) {
                if (properties == null) {
                    properties = MAPPER.createArrayNode();
                }
                ObjectNode prop = properties.addObject();
                prop.put("key", child.getAttribute("key"));
                prop.put("value", child.getAttribute("value"));
            }
        }
        return properties;
    }

    private static ObjectNode extraAttrs(Element e, Set<String> skip) {
        ObjectNode attrs = MAPPER.createObjectNode();
        NamedNodeMap map = e.getAttributes();
        for (int i = 0; i < map.getLength(); i++) {
            Attr attr = (Attr) map.item(i);
            String qname = attr.getName();
            if (qname.startsWith("xmlns")) {
                continue;
            }
            String ns = attr.getNamespaceURI();
            if (XSI_NS.equals(ns)) {
                continue;
            }
            String local = attr.getLocalName() != null ? attr.getLocalName() : localName(qname);
            if (skip.contains(local)) {
                continue;
            }
            attrs.put(local, attr.getValue());
        }
        return attrs.isEmpty() ? null : attrs;
    }

    private static int[] readBounds(Element el) {
        int x = 0;
        int y = 0;
        int w = -1;
        int h = -1;
        for (Element child : childElements(el)) {
            if ("bounds".equals(localName(child.getNodeName()))) {
                x = parseIntAttr(child, "x", 0);
                y = parseIntAttr(child, "y", 0);
                w = parseIntAttr(child, "width", -1);
                h = parseIntAttr(child, "height", -1);
            }
        }
        return new int[]{x, y, w, h};
    }

    private static int parseIntAttr(Element el, String name, int def) {
        String value = el.getAttribute(name);
        if (value == null || value.isEmpty()) {
            return def;
        }
        try {
            return (int) Math.round(Double.parseDouble(value.trim()));
        } catch (NumberFormatException e) {
            return def;
        }
    }

    private static int parseNumberAttr(Element el, String name) {
        return parseIntAttr(el, name, 0);
    }

    private static void copyIfPresent(ObjectNode from, ObjectNode to, String field) {
        JsonNode value = from.get(field);
        if (value != null && !value.isNull()) {
            to.set(field, value.deepCopy());
        }
    }

    private static void applyArchiAttrs(Element el, JsonNode attrs, Set<String> alsoSkip) {
        if (attrs == null || !attrs.isObject()) {
            return;
        }
        for (Iterator<Map.Entry<String, JsonNode>> it = attrs.fields(); it.hasNext(); ) {
            Map.Entry<String, JsonNode> entry = it.next();
            String key = entry.getKey();
            if (key == null || key.isEmpty() || key.startsWith("xmlns")
                    || ALWAYS_SKIP_ATTRS.contains(key) || alsoSkip.contains(key)) {
                continue;
            }
            JsonNode value = entry.getValue();
            if (value == null || value.isNull()) {
                continue;
            }
            el.setAttribute(key, value.asText());
        }
    }

    private static void addTextChildren(Document doc, Element el, JsonNode entity) {
        String docText = entity.path("documentation").asText("");
        if (!docText.isEmpty()) {
            Element documentation = doc.createElement("documentation");
            documentation.setTextContent(docText);
            el.appendChild(documentation);
        }
        ArrayNode props = toArray(entity.path("properties"));
        if (props != null) {
            addProperties(doc, el, props);
        }
    }

    private static ArrayNode toArray(JsonNode node) {
        return node != null && node.isArray() && !node.isEmpty() ? (ArrayNode) node : null;
    }

    private static void addProperties(Document doc, Element el, ArrayNode props) {
        for (JsonNode prop : props) {
            Element property = doc.createElement("property");
            property.setAttribute("key", prop.path("key").asText(""));
            property.setAttribute("value", prop.path("value").asText(""));
            el.appendChild(property);
        }
    }

    private static String text(JsonNode node, String field, String def) {
        JsonNode value = node.get(field);
        return value == null || value.isNull() ? def : value.asText(def);
    }

    private static String nonEmpty(String value, String def) {
        return value == null || value.isBlank() ? def : value;
    }

    private static String intText(JsonNode node, int def) {
        if (node == null || node.isNull()) {
            return Integer.toString(def);
        }
        double value = node.asDouble(def);
        return Integer.toString((int) Math.round(value));
    }

    private static String capitalize(String value) {
        if (value == null || value.isEmpty()) {
            return value;
        }
        return Character.toUpperCase(value.charAt(0)) + value.substring(1);
    }

    private static String lowerFirst(String value) {
        if (value == null || value.isEmpty()) {
            return value;
        }
        return Character.toLowerCase(value.charAt(0)) + value.substring(1);
    }

    private static String elementClass(String internal) {
        String cls = INTERNAL_TO_ELEMENT_CLASS.get(internal);
        if (cls != null) {
            return cls;
        }
        return capitalize(internal);
    }

    private static String relationshipClass(String internal) {
        String cls = INTERNAL_TO_REL_CLASS.get(internal);
        if (cls != null) {
            return cls;
        }
        return capitalize(internal) + "Relationship";
    }

    private static String folderTypeForElement(String internal) {
        if (internal.startsWith("business")) {
            return "business";
        }
        if (internal.startsWith("application") || "dataObject".equals(internal)) {
            return "application";
        }
        if (internal.startsWith("technology") || internal.equals("node") || internal.equals("device")
                || internal.equals("systemSoftware") || internal.equals("artifact")
                || internal.equals("network") || internal.equals("path")
                || internal.equals("equipment") || internal.equals("facility")
                || internal.equals("distributionNetwork") || internal.equals("material")) {
            return "technology";
        }
        if (internal.startsWith("strategy") || internal.equals("resource") || internal.equals("capability")
                || internal.equals("valueStream") || internal.equals("courseOfAction")) {
            return "strategy";
        }
        if (Set.of("stakeholder", "driver", "assessment", "goal", "outcome", "principle",
                "requirement", "constraint", "meaning", "value").contains(internal)) {
            return "motivation";
        }
        if (Set.of("workPackage", "deliverable", "implementationEvent", "plateau", "gap").contains(internal)) {
            return "implementation_migration";
        }
        return "other";
    }

    /**
     * Converts Archi RelativeBendpoint segments (start/end relative dimensions + weight
     * (i+1)/(n+1) between source and target anchor centers) into absolute diagram points.
     */
    private static ArrayNode bendpointsToAbsolute(ArrayNode raw, JsonNode sourceNode, JsonNode targetNode) {
        double[] source = nodeCenter(sourceNode);
        double[] target = nodeCenter(targetNode);
        int n = raw.size();
        ArrayNode points = MAPPER.createArrayNode();
        for (int i = 0; i < n; i++) {
            JsonNode bp = raw.get(i);
            double w = (i + 1.0) / (n + 1.0);
            double px = (1 - w) * (source[0] + bp.path("startX").asDouble(0))
                    + w * (target[0] + bp.path("endX").asDouble(0));
            double py = (1 - w) * (source[1] + bp.path("startY").asDouble(0))
                    + w * (target[1] + bp.path("endY").asDouble(0));
            ObjectNode point = points.addObject();
            point.put("x", round2(px));
            point.put("y", round2(py));
        }
        return points;
    }

    private static double[] nodeCenter(JsonNode node) {
        double x = node.path("x").asDouble(0);
        double y = node.path("y").asDouble(0);
        double w = node.path("w").asDouble(DEFAULT_NODE_WIDTH);
        double h = node.path("h").asDouble(DEFAULT_NODE_HEIGHT);
        return new double[]{x + w / 2.0, y + h / 2.0};
    }

    private static double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }

    /**
     * Archi stores bendpoints relative to source/target anchor centers. If the imported raw
     * relative bendpoints are still consistent with the current absolute points, they are
     * written back unchanged (exact round-trip). Otherwise (bendpoints were edited or added
     * in WebArchi) relative values are derived from the absolute points with equal start/end
     * dimensions, which renders identically in Archi for the current node positions.
     */
    private static List<int[]> computeBendpointSegments(JsonNode edge, JsonNode sourceNode, JsonNode targetNode) {
        List<int[]> result = new ArrayList<>();
        ArrayNode raw = edge.path("archiBendpoints").isArray() ? (ArrayNode) edge.path("archiBendpoints") : null;
        ArrayNode points = edge.path("bendpoints").isArray() ? (ArrayNode) edge.path("bendpoints") : null;

        if (raw != null && !raw.isEmpty()) {
            boolean consistent = points == null || points.isEmpty();
            if (!consistent && points.size() == raw.size()) {
                ArrayNode derived = bendpointsToAbsolute(raw, sourceNode, targetNode);
                consistent = true;
                for (int i = 0; i < points.size(); i++) {
                    if (Math.abs(points.get(i).path("x").asDouble() - derived.get(i).path("x").asDouble()) > 1.0
                            || Math.abs(points.get(i).path("y").asDouble() - derived.get(i).path("y").asDouble()) > 1.0) {
                        consistent = false;
                        break;
                    }
                }
            }
            if (consistent) {
                for (JsonNode bp : raw) {
                    result.add(new int[]{
                            (int) Math.round(bp.path("startX").asDouble(0)),
                            (int) Math.round(bp.path("startY").asDouble(0)),
                            (int) Math.round(bp.path("endX").asDouble(0)),
                            (int) Math.round(bp.path("endY").asDouble(0))});
                }
                return result;
            }
        }

        if (points != null && !points.isEmpty()) {
            double[] source = nodeCenter(sourceNode);
            double[] target = nodeCenter(targetNode);
            int n = points.size();
            for (int i = 0; i < n; i++) {
                double w = (i + 1.0) / (n + 1.0);
                double baseX = (1 - w) * source[0] + w * target[0];
                double baseY = (1 - w) * source[1] + w * target[1];
                int dx = (int) Math.round(points.get(i).path("x").asDouble(baseX) - baseX);
                int dy = (int) Math.round(points.get(i).path("y").asDouble(baseY) - baseY);
                result.add(new int[]{dx, dy, dx, dy});
            }
        }
        return result;
    }

    private static boolean isExportableNode(JsonNode node, Set<String> exportedElementIds, JsonNode views) {
        if (!node.isObject()) {
            return false;
        }
        String kind = node.path("kind").asText("element");
        return switch (kind) {
            case "note", "group", "sticky", "sketchActor" -> true;
            case "image" -> !node.path("imagePath").asText("").isEmpty();
            case "reference" -> {
                String referencedViewId = node.path("referencedViewId").asText("");
                yield !referencedViewId.isEmpty() && views.has(referencedViewId);
            }
            default -> exportedElementIds.contains(node.path("elementId").asText(""));
        };
    }

    private static boolean isContainerKind(JsonNode node) {
        String kind = node.path("kind").asText("element");
        return "group".equals(kind) || "sticky".equals(kind) || !node.has("kind") || "element".equals(kind);
    }

    private static void applyStyleAndAttrs(Element el, JsonNode node, Set<String> alsoSkip) {
        Set<String> skip = new HashSet<>(alsoSkip);
        String fill = node.path("fillColor").asText("");
        if (!fill.isEmpty()) {
            el.setAttribute("fillColor", fill);
        }
        skip.add("fillColor");
        String line = node.path("lineColor").asText("");
        if (!line.isEmpty()) {
            el.setAttribute("lineColor", line);
        }
        skip.add("lineColor");
        String fontColor = node.path("fontColor").asText("");
        if (!fontColor.isEmpty()) {
            el.setAttribute("fontColor", fontColor);
            skip.add("fontColor");
        }
        if (node.has("lineWidth") && !node.path("lineWidth").isNull()) {
            el.setAttribute("lineWidth", intText(node.path("lineWidth"), 1));
            skip.add("lineWidth");
        }
        if (node.has("alpha") && !node.path("alpha").isNull()) {
            el.setAttribute("alpha", intText(node.path("alpha"), 255));
            skip.add("alpha");
        }
        if (hasFontOverride(node)) {
            el.setAttribute("font", buildFontAttr(node, node.path("archiAttrs").path("font").asText("")));
            skip.add("font");
        }
        if (node.has("textAlignment") && !node.path("textAlignment").isNull()) {
            el.setAttribute("textAlignment", intText(node.path("textAlignment"), 2));
            skip.add("textAlignment");
        }
        applyArchiAttrs(el, node.path("archiAttrs"), skip);
    }

    private static boolean hasFontOverride(JsonNode node) {
        return (node.has("fontSize") && !node.path("fontSize").isNull())
                || (node.has("fontBold") && !node.path("fontBold").isNull())
                || (node.has("fontItalic") && !node.path("fontItalic").isNull())
                || (node.has("fontFamily") && !node.path("fontFamily").asText("").isBlank());
    }

    /**
     * Builds an SWT FontData-compatible "font" attribute. The compact GTK form
     * ("1|name|size|style|GTK|1|") is accepted by both the GTK and Windows SWT parsers.
     * Unedited fonts are left untouched in archiAttrs to preserve the original string.
     */
    private static String buildFontAttr(JsonNode node, String rawFont) {
        String name = "Arial";
        int size = 12;
        int rawStyle = 0;
        if (rawFont != null && !rawFont.isEmpty()) {
            String[] parts = rawFont.split("\\|", -1);
            if (parts.length >= 4) {
                if (!parts[1].isEmpty()) {
                    name = parts[1];
                }
                try {
                    double parsedSize = Double.parseDouble(parts[2]);
                    if (parsedSize > 0) {
                        size = (int) Math.round(parsedSize);
                    }
                } catch (NumberFormatException ignored) {
                    // keep default size
                }
                try {
                    rawStyle = Integer.parseInt(parts[3]);
                } catch (NumberFormatException ignored) {
                    // keep normal style
                }
            }
        }
        if (node.has("fontSize") && !node.path("fontSize").isNull()) {
            size = Math.max(6, Math.min(96, node.path("fontSize").asInt(size)));
        }
        boolean bold = node.has("fontBold") ? node.path("fontBold").asBoolean((rawStyle & 1) != 0) : (rawStyle & 1) != 0;
        boolean italic = node.has("fontItalic") ? node.path("fontItalic").asBoolean((rawStyle & 2) != 0) : (rawStyle & 2) != 0;
        if (node.has("fontFamily") && !node.path("fontFamily").asText("").isBlank()) {
            name = node.path("fontFamily").asText("").trim();
        }
        int style = (bold ? 1 : 0) | (italic ? 2 : 0);
        return "1|" + name + "|" + size + "|" + style + "|GTK|1|";
    }

    private static void buildDiagramObject(Document doc, Element parentEl, String nodeId, JsonNode nodes,
                                           Map<String, List<String>> childrenByParent, Set<String> exportedElementIds,
                                           JsonNode views, Map<String, Element> nodeEls, Set<String> exportedNodeIds,
                                           Set<String> visited, int parentAbsX, int parentAbsY, boolean nested, int depth) {
        if (depth > 32 || visited.contains(nodeId)) {
            return;
        }
        JsonNode node = nodes.path(nodeId);
        if (!isExportableNode(node, exportedElementIds, views)) {
            return;
        }
        String kind = node.path("kind").asText("element");
        int absX = (int) Math.round(node.path("x").asDouble(0));
        int absY = (int) Math.round(node.path("y").asDouble(0));
        int x = nested ? absX - parentAbsX : absX;
        int y = nested ? absY - parentAbsY : absY;
        int defaultWidth = switch (kind) {
            case "note" -> DEFAULT_NOTE_WIDTH;
            case "group" -> DEFAULT_GROUP_WIDTH;
            case "reference" -> DEFAULT_REFERENCE_WIDTH;
            default -> DEFAULT_NODE_WIDTH;
        };
        int defaultHeight = switch (kind) {
            case "note" -> DEFAULT_NOTE_HEIGHT;
            case "group" -> DEFAULT_GROUP_HEIGHT;
            case "reference" -> DEFAULT_REFERENCE_HEIGHT;
            default -> DEFAULT_NODE_HEIGHT;
        };

        Element child = doc.createElement("child");
        child.setAttribute("id", nodeId);
        switch (kind) {
            case "group" -> {
                child.setAttribute("xsi:type", "archimate:Group");
                String name = node.path("name").asText("");
                if (!name.isEmpty()) {
                    child.setAttribute("name", name);
                }
                applyStyleAndAttrs(child, node, Set.of("name"));
            }
            case "note" -> {
                child.setAttribute("xsi:type", "archimate:Note");
                applyStyleAndAttrs(child, node, Set.of());
            }
            case "reference" -> {
                child.setAttribute("xsi:type", "archimate:DiagramModelReference");
                child.setAttribute("model", node.path("referencedViewId").asText(""));
                applyStyleAndAttrs(child, node, Set.of("model"));
            }
            case "image" -> {
                child.setAttribute("xsi:type", "archimate:DiagramModelImage");
                child.setAttribute("imagePath", node.path("imagePath").asText(""));
                applyStyleAndAttrs(child, node, Set.of("imagePath"));
            }
            case "sticky" -> {
                child.setAttribute("xsi:type", "archimate:SketchModelSticky");
                applyStyleAndAttrs(child, node, Set.of());
            }
            case "sketchActor" -> {
                child.setAttribute("xsi:type", "archimate:SketchModelActor");
                String name = node.path("name").asText("");
                if (!name.isEmpty()) {
                    child.setAttribute("name", name);
                }
                applyStyleAndAttrs(child, node, Set.of("name"));
            }
            default -> {
                String elementId = node.path("elementId").asText("");
                if (!exportedElementIds.contains(elementId)) {
                    return;
                }
                child.setAttribute("xsi:type", "archimate:DiagramObject");
                child.setAttribute("archimateElement", elementId);
                applyStyleAndAttrs(child, node, Set.of("archimateElement"));
            }
        }
        Element bounds = doc.createElement("bounds");
        bounds.setAttribute("x", Integer.toString(x));
        bounds.setAttribute("y", Integer.toString(y));
        bounds.setAttribute("width", intText(node.path("w"), defaultWidth));
        bounds.setAttribute("height", intText(node.path("h"), defaultHeight));
        child.appendChild(bounds);
        if ("note".equals(kind) || "sticky".equals(kind)) {
            String text = node.path("text").asText("");
            if (!text.isEmpty()) {
                Element content = doc.createElement("content");
                content.setTextContent(text);
                child.appendChild(content);
            }
        }
        parentEl.appendChild(child);
        nodeEls.put(nodeId, child);
        exportedNodeIds.add(nodeId);
        visited.add(nodeId);
        if (!"group".equals(kind) && !"element".equals(kind) && !"sticky".equals(kind)) {
            return;
        }
        for (String childId : childrenByParent.getOrDefault(nodeId, List.of())) {
            buildDiagramObject(doc, child, childId, nodes, childrenByParent, exportedElementIds, views,
                    nodeEls, exportedNodeIds, visited, absX, absY, true, depth + 1);
        }
    }

    private static Element createFolderElement(Document doc, String id, String name, String type) {
        Element folder = doc.createElement("folder");
        folder.setAttribute("name", name == null ? "" : name);
        folder.setAttribute("id", id);
        String cleanType = sanitizeFolderType(type);
        if (cleanType != null) {
            folder.setAttribute("type", cleanType);
        }
        return folder;
    }

    private static String sanitizeFolderType(String type) {
        if (type == null || type.isBlank()) {
            return null;
        }
        String value = type.trim();
        if ("user".equals(value)) {
            return null;
        }
        if (VALID_FOLDER_TYPES.contains(value)) {
            return value;
        }
        if ("connectors".equals(value)) {
            // Legacy Archi 4 folder for junctions; Archi 5 stores junctions in "Other".
            return "other";
        }
        return null;
    }

    private static Element ensureFolderElement(Document doc, Element root, JsonNode modelFolders, String folderId,
                                               Map<String, Element> folderEls, Set<String> visiting,
                                               Map<String, String> folderIdByType) {
        Element existing = folderEls.get(folderId);
        if (existing != null) {
            return existing;
        }
        if (!visiting.add(folderId)) {
            return null; // broken cycle in parent references
        }
        JsonNode folder = modelFolders.path(folderId);
        String name = folder.path("name").asText("");
        String type = sanitizeFolderType(folder.path("type").asText(""));
        Element el = createFolderElement(doc, folderId, name, type);
        String parentId = folder.path("parentId").asText("");
        Element parentEl = null;
        if (!parentId.isEmpty() && !parentId.equals(folderId) && modelFolders.has(parentId)) {
            parentEl = ensureFolderElement(doc, root, modelFolders, parentId, folderEls, visiting, folderIdByType);
        }
        (parentEl != null ? parentEl : root).appendChild(el);
        folderEls.put(folderId, el);
        if (type != null) {
            folderIdByType.putIfAbsent(type, folderId);
        }
        visiting.remove(folderId);
        return el;
    }

    private static Element folderForEntity(Document doc, Element root, String folderId, String fallbackType,
                                           Map<String, Element> folderEls, Map<String, String> folderIdByType) {
        if (folderId != null && !folderId.isEmpty()) {
            Element target = folderEls.get(folderId);
            if (target != null) {
                return target;
            }
        }
        String existingId = folderIdByType.get(fallbackType);
        if (existingId != null) {
            Element target = folderEls.get(existingId);
            if (target != null) {
                return target;
            }
        }
        String newId = UUID.randomUUID().toString();
        Element folder = createFolderElement(doc, newId, defaultFolderLabel(fallbackType), fallbackType);
        root.appendChild(folder);
        folderEls.put(newId, folder);
        folderIdByType.put(fallbackType, newId);
        return folder;
    }

    private static String defaultFolderLabel(String type) {
        for (String[] spec : DEFAULT_FOLDERS) {
            if (spec[0].equals(type)) {
                return spec[1];
            }
        }
        return "Other";
    }

    private static String archiVersion(String version) {
        if (version != null && version.matches("\\d+\\.\\d+\\.\\d+")) {
            return version;
        }
        return "5.0.2";
    }
}
