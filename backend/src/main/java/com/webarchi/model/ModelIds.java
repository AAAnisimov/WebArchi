package com.webarchi.model;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Converts model object identifiers between the canonical UUID representation used by the
 * database/API and the Archi {@code id-<32 hex>} representation used in .archimate files.
 */
public final class ModelIds {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Pattern ARCHI_UUID = Pattern.compile("^id-([0-9a-fA-F]{32})$");
    private static final Pattern UUID_RE = Pattern.compile(
            "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");

    private ModelIds() {
    }

    public static ObjectNode toUuidIds(JsonNode source) {
        return convert(source, false);
    }

    public static ObjectNode toArchiIds(JsonNode source) {
        return convert(source, true);
    }

    private static ObjectNode convert(JsonNode source, boolean toArchi) {
        ObjectNode model = source != null && source.isObject()
                ? ((ObjectNode) source).deepCopy()
                : MAPPER.createObjectNode();
        ObjectNode meta = objectOrNull(model.get("meta"));
        if (meta != null && meta.hasNonNull("id")) {
            meta.put("id", convertId(meta.get("id").asText(), toArchi));
        }
        convertEntities(model, "folders", toArchi, "parentId");
        convertEntities(model, "elements", toArchi, "folderId");
        convertEntities(model, "relationships", toArchi, "folderId", "sourceId", "targetId");
        convertViews(model, toArchi);
        return model;
    }

    private static void convertEntities(ObjectNode model, String field, boolean toArchi, String... refs) {
        JsonNode container = model.get(field);
        if (container == null || !container.isObject()) {
            return;
        }
        ObjectNode out = MAPPER.createObjectNode();
        Iterator<Map.Entry<String, JsonNode>> entries = container.fields();
        while (entries.hasNext()) {
            Map.Entry<String, JsonNode> entry = entries.next();
            String newId = convertId(entry.getKey(), toArchi);
            JsonNode value = entry.getValue();
            if (value != null && value.isObject()) {
                ObjectNode object = ((ObjectNode) value).deepCopy();
                object.put("id", newId);
                for (String ref : refs) {
                    convertRef(object, ref, toArchi);
                }
                out.set(newId, object);
            } else if (value != null) {
                out.set(newId, value.deepCopy());
            }
        }
        model.set(field, out);
    }

    private static void convertViews(ObjectNode model, boolean toArchi) {
        JsonNode viewsIn = model.get("views");
        if (viewsIn == null || !viewsIn.isObject()) {
            return;
        }
        ObjectNode viewsOut = MAPPER.createObjectNode();
        Iterator<Map.Entry<String, JsonNode>> entries = viewsIn.fields();
        while (entries.hasNext()) {
            Map.Entry<String, JsonNode> entry = entries.next();
            String viewId = convertId(entry.getKey(), toArchi);
            JsonNode value = entry.getValue();
            if (value == null || !value.isObject()) {
                if (value != null) {
                    viewsOut.set(viewId, value.deepCopy());
                }
                continue;
            }
            ObjectNode view = ((ObjectNode) value).deepCopy();
            view.put("id", viewId);
            convertRef(view, "folderId", toArchi);
            view.set("nodes", convertDiagramObjects(view.get("nodes"), toArchi,
                    "elementId", "parentId", "referencedViewId"));
            view.set("edges", convertDiagramObjects(view.get("edges"), toArchi,
                    "relationshipId", "sourceNodeId", "targetNodeId"));
            viewsOut.set(viewId, view);
        }
        model.set("views", viewsOut);
    }

    private static ObjectNode convertDiagramObjects(JsonNode source, boolean toArchi, String... refs) {
        ObjectNode out = MAPPER.createObjectNode();
        if (source == null || !source.isObject()) {
            return out;
        }
        Iterator<Map.Entry<String, JsonNode>> entries = source.fields();
        while (entries.hasNext()) {
            Map.Entry<String, JsonNode> entry = entries.next();
            String newId = convertId(entry.getKey(), toArchi);
            JsonNode value = entry.getValue();
            if (value != null && value.isObject()) {
                ObjectNode object = ((ObjectNode) value).deepCopy();
                object.put("id", newId);
                for (String ref : refs) {
                    convertRef(object, ref, toArchi);
                }
                out.set(newId, object);
            } else if (value != null) {
                out.set(newId, value.deepCopy());
            }
        }
        return out;
    }

    private static void convertRef(ObjectNode object, String field, boolean toArchi) {
        if (object.hasNonNull(field)) {
            String raw = object.get(field).asText("");
            if (!raw.isEmpty()) {
                object.put(field, convertId(raw, toArchi));
            }
        }
    }

    private static ObjectNode objectOrNull(JsonNode node) {
        return node != null && node.isObject() ? (ObjectNode) node : null;
    }

    private static String convertId(String raw, boolean toArchi) {
        if (raw == null || raw.isEmpty()) {
            return raw;
        }
        if (!toArchi) {
            Matcher matcher = ARCHI_UUID.matcher(raw);
            if (matcher.matches()) {
                return hyphenate(matcher.group(1).toLowerCase());
            }
            if (UUID_RE.matcher(raw).matches()) {
                return UUID.fromString(raw).toString();
            }
            return UUID.nameUUIDFromBytes(("webarchi:" + raw).getBytes(StandardCharsets.UTF_8)).toString();
        }
        if (ARCHI_UUID.matcher(raw).matches()) {
            return raw.toLowerCase();
        }
        if (UUID_RE.matcher(raw).matches()) {
            return "id-" + raw.toLowerCase().replace("-", "");
        }
        return "id-" + UUID.nameUUIDFromBytes(("webarchi:" + raw).getBytes(StandardCharsets.UTF_8))
                .toString().replace("-", "");
    }

    private static String hyphenate(String hex) {
        return hex.substring(0, 8) + "-" + hex.substring(8, 12) + "-"
                + hex.substring(12, 16) + "-" + hex.substring(16, 20) + "-" + hex.substring(20, 32);
    }
}
