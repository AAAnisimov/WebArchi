package com.webarchi.repo;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.webarchi.model.ModelOps;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.Base64;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Persistent store for the partially normalized model: metadata (JSONB), folders, elements,
 * relationships, views (layout nodes/edges as JSONB per view) and embedded images (bytea).
 * The JSON model shape used by the API and the in-memory collaboration rooms is assembled from
 * these tables and can be written back incrementally per primitive.
 */
@Repository
public class ProjectModelRepository {

    private static final Logger log = LoggerFactory.getLogger(ProjectModelRepository.class);
    private static final Set<String> FOLDER_KEYS = Set.of("id", "name", "parentId", "type");
    private static final Set<String> ELEMENT_KEYS = Set.of(
            "id", "type", "name", "folderId", "documentation", "properties", "archiAttrs");
    private static final Set<String> RELATIONSHIP_KEYS = Set.of(
            "id", "type", "name", "folderId", "documentation", "sourceId", "targetId", "properties", "archiAttrs");
    private static final Set<String> VIEW_KEYS = Set.of(
            "id", "name", "kind", "folderId", "documentation", "viewpoint", "properties", "nodes", "edges", "archiAttrs");

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    public ProjectModelRepository(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    public ObjectNode loadModel(UUID projectId, String fallbackName) {
        ObjectNode model = mapper.createObjectNode();
        model.set("meta", loadMeta(projectId, fallbackName));

        ObjectNode folders = model.putObject("folders");
        jdbc.query("""
                        select id, name, parent_id, type, extra::text as extra
                        from project_folders where project_id = ? order by id
                        """,
                rs -> {
                    ObjectNode node = parseObject(rs.getString("extra"));
                    String id = rs.getString("id");
                    node.put("id", id);
                    node.put("name", rs.getString("name") == null ? "" : rs.getString("name"));
                    if (rs.getString("parent_id") != null) {
                        node.put("parentId", rs.getString("parent_id"));
                    }
                    if (rs.getString("type") != null) {
                        node.put("type", rs.getString("type"));
                    }
                    folders.set(id, node);
                }, projectId);

        ObjectNode elements = model.putObject("elements");
        jdbc.query("""
                        select id, type, name, folder_id, documentation,
                               properties::text as properties, archi_attrs::text as archi_attrs,
                               extra::text as extra
                        from project_elements where project_id = ? order by id
                        """,
                rs -> {
                    ObjectNode node = parseObject(rs.getString("extra"));
                    String id = rs.getString("id");
                    node.put("id", id);
                    node.put("type", rs.getString("type"));
                    node.put("name", rs.getString("name"));
                    if (rs.getString("folder_id") != null) {
                        node.put("folderId", rs.getString("folder_id"));
                    }
                    if (rs.getString("documentation") != null) {
                        node.put("documentation", rs.getString("documentation"));
                    }
                    JsonNode properties = parseJson(rs.getString("properties"));
                    if (properties.isArray() && !properties.isEmpty()) {
                        node.set("properties", properties);
                    }
                    JsonNode attrs = parseJson(rs.getString("archi_attrs"));
                    if (attrs.isObject() && !attrs.isEmpty()) {
                        node.set("archiAttrs", attrs);
                    }
                    elements.set(id, node);
                }, projectId);

        ObjectNode relationships = model.putObject("relationships");
        jdbc.query("""
                        select id, type, name, folder_id, documentation, source_id, target_id,
                               properties::text as properties, archi_attrs::text as archi_attrs,
                               extra::text as extra
                        from project_relationships where project_id = ? order by id
                        """,
                rs -> {
                    ObjectNode node = parseObject(rs.getString("extra"));
                    String id = rs.getString("id");
                    node.put("id", id);
                    node.put("type", rs.getString("type"));
                    node.put("name", rs.getString("name"));
                    if (rs.getString("folder_id") != null) {
                        node.put("folderId", rs.getString("folder_id"));
                    }
                    if (rs.getString("documentation") != null) {
                        node.put("documentation", rs.getString("documentation"));
                    }
                    node.put("sourceId", rs.getString("source_id") == null ? "" : rs.getString("source_id"));
                    node.put("targetId", rs.getString("target_id") == null ? "" : rs.getString("target_id"));
                    JsonNode properties = parseJson(rs.getString("properties"));
                    if (properties.isArray() && !properties.isEmpty()) {
                        node.set("properties", properties);
                    }
                    JsonNode attrs = parseJson(rs.getString("archi_attrs"));
                    if (attrs.isObject() && !attrs.isEmpty()) {
                        node.set("archiAttrs", attrs);
                    }
                    relationships.set(id, node);
                }, projectId);

        ObjectNode views = model.putObject("views");
        jdbc.query("""
                        select id, name, kind, folder_id, documentation, viewpoint,
                               properties::text as properties, nodes::text as nodes, edges::text as edges,
                               archi_attrs::text as archi_attrs, extra::text as extra
                        from project_views where project_id = ? order by id
                        """,
                rs -> {
                    ObjectNode node = parseObject(rs.getString("extra"));
                    String id = rs.getString("id");
                    node.put("id", id);
                    node.put("name", rs.getString("name"));
                    if (rs.getString("kind") != null) {
                        node.put("kind", rs.getString("kind"));
                    }
                    if (rs.getString("folder_id") != null) {
                        node.put("folderId", rs.getString("folder_id"));
                    }
                    if (rs.getString("documentation") != null) {
                        node.put("documentation", rs.getString("documentation"));
                    }
                    if (rs.getString("viewpoint") != null) {
                        node.put("viewpoint", rs.getString("viewpoint"));
                    }
                    JsonNode properties = parseJson(rs.getString("properties"));
                    if (properties.isArray() && !properties.isEmpty()) {
                        node.set("properties", properties);
                    }
                    JsonNode nodes = parseJson(rs.getString("nodes"));
                    node.set("nodes", nodes.isObject() ? nodes : mapper.createObjectNode());
                    JsonNode edges = parseJson(rs.getString("edges"));
                    node.set("edges", edges.isObject() ? edges : mapper.createObjectNode());
                    JsonNode attrs = parseJson(rs.getString("archi_attrs"));
                    if (attrs.isObject() && !attrs.isEmpty()) {
                        node.set("archiAttrs", attrs);
                    }
                    views.set(id, node);
                }, projectId);

        ObjectNode images = mapper.createObjectNode();
        jdbc.query("select path, mime, name, data from project_images where project_id = ? order by path",
                rs -> {
                    ObjectNode image = mapper.createObjectNode();
                    image.put("dataUrl", "data:" + rs.getString("mime") + ";base64,"
                            + Base64.getEncoder().encodeToString(rs.getBytes("data")));
                    if (rs.getString("name") != null) {
                        image.put("name", rs.getString("name"));
                    }
                    images.set(rs.getString("path"), image);
                }, projectId);
        if (!images.isEmpty()) {
            model.set("images", images);
        }
        return ModelOps.normalize(model, fallbackName);
    }

    /**
     * Replaces all stored model rows of a project with the given JSON model (used on project
     * creation and .archimate import). Must run inside a transaction.
     */
    public void replaceModel(UUID projectId, ObjectNode rawModel) {
        ObjectNode model = ModelOps.normalize(rawModel, "Model");
        jdbc.update("delete from project_images where project_id = ?", projectId);
        jdbc.update("delete from project_views where project_id = ?", projectId);
        jdbc.update("delete from project_relationships where project_id = ?", projectId);
        jdbc.update("delete from project_elements where project_id = ?", projectId);
        jdbc.update("delete from project_folders where project_id = ?", projectId);
        jdbc.update("delete from project_model_meta where project_id = ?", projectId);

        upsertMeta(projectId, model.path("meta"));
        Iterator<Map.Entry<String, JsonNode>> folders = model.path("folders").fields();
        while (folders.hasNext()) {
            Map.Entry<String, JsonNode> entry = folders.next();
            JsonNode folder = entry.getValue();
            upsertFolder(projectId, folder.path("id").asText(entry.getKey()), folder);
        }
        Iterator<Map.Entry<String, JsonNode>> elements = model.path("elements").fields();
        while (elements.hasNext()) {
            Map.Entry<String, JsonNode> entry = elements.next();
            JsonNode element = entry.getValue();
            upsertElement(projectId, element.path("id").asText(entry.getKey()), element);
        }
        Iterator<Map.Entry<String, JsonNode>> relationships = model.path("relationships").fields();
        while (relationships.hasNext()) {
            Map.Entry<String, JsonNode> entry = relationships.next();
            JsonNode relationship = entry.getValue();
            upsertRelationship(projectId, relationship.path("id").asText(entry.getKey()), relationship);
        }
        Iterator<Map.Entry<String, JsonNode>> views = model.path("views").fields();
        while (views.hasNext()) {
            Map.Entry<String, JsonNode> entry = views.next();
            JsonNode view = entry.getValue();
            upsertView(projectId, view.path("id").asText(entry.getKey()), view);
        }
        JsonNode images = model.path("images");
        if (images.isObject()) {
            Iterator<Map.Entry<String, JsonNode>> imageEntries = images.fields();
            while (imageEntries.hasNext()) {
                Map.Entry<String, JsonNode> entry = imageEntries.next();
                upsertImage(projectId, entry.getKey(), entry.getValue());
            }
        }
    }

    /**
     * Persists only the rows affected by the primitives: the final entity state is taken from
     * {@code after}, so cascading changes expressed by additional primitives are handled too.
     */
    public void persistDelta(UUID projectId, ObjectNode before, ObjectNode after, JsonNode primitives) {
        Set<String> folders = new HashSet<>();
        Set<String> elements = new HashSet<>();
        Set<String> relationships = new HashSet<>();
        Set<String> views = new HashSet<>();
        Set<String> images = new HashSet<>();
        boolean metaChanged = false;
        if (primitives != null) {
            for (JsonNode primitive : primitives) {
                String kind = primitive.path("kind").asText("");
                String id = primitive.path("id").asText("");
                switch (kind) {
                    case "meta" -> metaChanged = true;
                    case "folder" -> {
                        if (!id.isEmpty()) folders.add(id);
                    }
                    case "element" -> {
                        if (!id.isEmpty()) elements.add(id);
                    }
                    case "relationship" -> {
                        if (!id.isEmpty()) relationships.add(id);
                    }
                    case "view" -> {
                        if (!id.isEmpty()) views.add(id);
                    }
                    case "node", "edge" -> {
                        String viewId = primitive.path("viewId").asText("");
                        if (!viewId.isEmpty()) views.add(viewId);
                    }
                    case "image" -> {
                        if (!id.isEmpty()) images.add(id);
                    }
                    default -> {
                        // unknown kinds are ignored by now; ModelOps validates them earlier
                    }
                }
            }
        }

        if (metaChanged) {
            upsertMeta(projectId, after.path("meta"));
        }
        for (String id : folders) {
            JsonNode folder = after.path("folders").get(id);
            if (folder != null && folder.isObject()) {
                upsertFolder(projectId, id, folder);
            } else {
                jdbc.update("delete from project_folders where project_id = ? and id = cast(? as uuid)", projectId, id);
            }
        }
        for (String id : elements) {
            JsonNode element = after.path("elements").get(id);
            if (element != null && element.isObject()) {
                upsertElement(projectId, id, element);
            } else {
                jdbc.update("delete from project_elements where project_id = ? and id = cast(? as uuid)", projectId, id);
            }
        }
        for (String id : relationships) {
            JsonNode relationship = after.path("relationships").get(id);
            if (relationship != null && relationship.isObject()) {
                upsertRelationship(projectId, id, relationship);
            } else {
                jdbc.update("delete from project_relationships where project_id = ? and id = cast(? as uuid)", projectId, id);
            }
        }
        for (String id : views) {
            JsonNode view = after.path("views").get(id);
            if (view != null && view.isObject()) {
                upsertView(projectId, id, view);
            } else {
                jdbc.update("delete from project_views where project_id = ? and id = cast(? as uuid)", projectId, id);
            }
        }
        for (String id : images) {
            JsonNode image = after.path("images").get(id);
            if (image != null && image.isObject()) {
                upsertImage(projectId, id, image);
            } else {
                jdbc.update("delete from project_images where project_id = ? and path = ?", projectId, id);
            }
        }
    }

    private ObjectNode loadMeta(UUID projectId, String fallbackName) {
        String raw = jdbc.query("select meta::text as meta from project_model_meta where project_id = ?",
                (rs, i) -> rs.getString(1), projectId).stream().findFirst().orElse(null);
        ObjectNode meta;
        if (raw == null) {
            meta = mapper.createObjectNode();
        } else {
            JsonNode parsed = parseJson(raw);
            meta = parsed.isObject() ? (ObjectNode) parsed : mapper.createObjectNode();
        }
        if (!meta.hasNonNull("name")) {
            meta.put("name", fallbackName == null || fallbackName.isBlank() ? "Модель" : fallbackName);
        }
        return meta;
    }

    private void upsertMeta(UUID projectId, JsonNode meta) {
        jdbc.update("""
                insert into project_model_meta(project_id, meta) values (?, cast(? as jsonb))
                on conflict (project_id) do update set meta = excluded.meta
                """, projectId, jsonOf(meta, "{}"));
    }

    private void upsertFolder(UUID projectId, String id, JsonNode folder) {
        jdbc.update("""
                insert into project_folders(project_id, id, name, parent_id, type, extra)
                values (?, cast(? as uuid), ?, cast(? as uuid), ?, cast(? as jsonb))
                on conflict (project_id, id) do update set
                    name = excluded.name, parent_id = excluded.parent_id,
                    type = excluded.type, extra = excluded.extra
                """,
                projectId, id, folder.path("name").asText(""), textOrNull(folder, "parentId"),
                textOrNull(folder, "type"), jsonOf(extraFor(folder, FOLDER_KEYS), "{}"));
    }

    private void upsertElement(UUID projectId, String id, JsonNode element) {
        jdbc.update("""
                insert into project_elements(project_id, id, type, name, folder_id, documentation,
                                             properties, archi_attrs, extra)
                values (?, cast(? as uuid), ?, ?, cast(? as uuid), ?, cast(? as jsonb), cast(? as jsonb), cast(? as jsonb))
                on conflict (project_id, id) do update set
                    type = excluded.type, name = excluded.name, folder_id = excluded.folder_id,
                    documentation = excluded.documentation, properties = excluded.properties,
                    archi_attrs = excluded.archi_attrs, extra = excluded.extra
                """,
                projectId, id, element.path("type").asText("businessActor"), element.path("name").asText(""),
                textOrNull(element, "folderId"), textOrNull(element, "documentation"),
                jsonArrayOf(element, "properties"), jsonObjectOf(element, "archiAttrs"),
                jsonOf(extraFor(element, ELEMENT_KEYS), "{}"));
    }

    private void upsertRelationship(UUID projectId, String id, JsonNode relationship) {
        jdbc.update("""
                insert into project_relationships(project_id, id, type, name, folder_id, documentation,
                                                  source_id, target_id, properties, archi_attrs, extra)
                values (?, cast(? as uuid), ?, ?, cast(? as uuid), ?, cast(? as uuid), cast(? as uuid),
                        cast(? as jsonb), cast(? as jsonb), cast(? as jsonb))
                on conflict (project_id, id) do update set
                    type = excluded.type, name = excluded.name, folder_id = excluded.folder_id,
                    documentation = excluded.documentation, source_id = excluded.source_id,
                    target_id = excluded.target_id, properties = excluded.properties,
                    archi_attrs = excluded.archi_attrs, extra = excluded.extra
                """,
                projectId, id, relationship.path("type").asText("association"),
                relationship.path("name").asText(""), textOrNull(relationship, "folderId"),
                textOrNull(relationship, "documentation"), textOrNull(relationship, "sourceId"),
                textOrNull(relationship, "targetId"),
                jsonArrayOf(relationship, "properties"), jsonObjectOf(relationship, "archiAttrs"),
                jsonOf(extraFor(relationship, RELATIONSHIP_KEYS), "{}"));
    }

    private void upsertView(UUID projectId, String id, JsonNode view) {
        jdbc.update("""
                insert into project_views(project_id, id, name, kind, folder_id, documentation, viewpoint,
                                          properties, nodes, edges, archi_attrs, extra)
                values (?, cast(? as uuid), ?, ?, cast(? as uuid), ?, ?, cast(? as jsonb), cast(? as jsonb),
                        cast(? as jsonb), cast(? as jsonb), cast(? as jsonb))
                on conflict (project_id, id) do update set
                    name = excluded.name, kind = excluded.kind, folder_id = excluded.folder_id,
                    documentation = excluded.documentation, viewpoint = excluded.viewpoint,
                    properties = excluded.properties, nodes = excluded.nodes, edges = excluded.edges,
                    archi_attrs = excluded.archi_attrs, extra = excluded.extra
                """,
                projectId, id, view.path("name").asText(""), textOrNull(view, "kind"),
                textOrNull(view, "folderId"), textOrNull(view, "documentation"),
                textOrNull(view, "viewpoint"), jsonArrayOf(view, "properties"),
                jsonObjectOf(view, "nodes"), jsonObjectOf(view, "edges"),
                jsonObjectOf(view, "archiAttrs"), jsonOf(extraFor(view, VIEW_KEYS), "{}"));
    }

    private void upsertImage(UUID projectId, String path, JsonNode image) {
        String dataUrl = image.path("dataUrl").asText("");
        if (!dataUrl.startsWith("data:image/")) {
            log.warn("Skipping image {}: unsupported data URL", path);
            return;
        }
        int semicolon = dataUrl.indexOf(';');
        int comma = dataUrl.indexOf(',');
        if (semicolon < 0 || comma < 0 || comma < semicolon) {
            log.warn("Skipping image {}: malformed data URL", path);
            return;
        }
        String mime = dataUrl.substring(5, semicolon);
        byte[] data;
        try {
            data = Base64.getDecoder().decode(dataUrl.substring(comma + 1));
        } catch (IllegalArgumentException e) {
            log.warn("Skipping image {}: invalid base64 data", path);
            return;
        }
        String name = textOrNull(image, "name");
        jdbc.update("""
                insert into project_images(project_id, path, mime, name, data) values (?, ?, ?, ?, ?)
                on conflict (project_id, path) do update set
                    mime = excluded.mime, name = excluded.name, data = excluded.data
                """, projectId, path, mime, name, data);
    }

    private ObjectNode parseObject(String json) {
        JsonNode parsed = parseJson(json);
        return parsed.isObject() ? (ObjectNode) parsed : mapper.createObjectNode();
    }

    private JsonNode parseJson(String json) {
        if (json == null || json.isBlank()) {
            return mapper.nullNode();
        }
        try {
            return mapper.readTree(json);
        } catch (Exception e) {
            return mapper.nullNode();
        }
    }

    private static String textOrNull(JsonNode node, String field) {
        if (node == null || !node.hasNonNull(field)) {
            return null;
        }
        String value = node.get(field).asText("");
        return value.isEmpty() ? null : value;
    }

    private static String jsonOf(JsonNode node, String fallback) {
        if (node == null || node.isNull() || node.isMissingNode()) {
            return fallback;
        }
        return node.toString();
    }

    private static String jsonArrayOf(JsonNode node, String field) {
        JsonNode value = node == null ? null : node.get(field);
        return value != null && value.isArray() ? value.toString() : "[]";
    }

    private static String jsonObjectOf(JsonNode node, String field) {
        JsonNode value = node == null ? null : node.get(field);
        return value != null && value.isObject() ? value.toString() : "{}";
    }

    private ObjectNode extraFor(JsonNode entity, Set<String> knownKeys) {
        ObjectNode extra = mapper.createObjectNode();
        if (entity == null || !entity.isObject()) {
            return extra;
        }
        Iterator<Map.Entry<String, JsonNode>> fields = entity.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> entry = fields.next();
            if (!knownKeys.contains(entry.getKey())) {
                extra.set(entry.getKey(), entry.getValue().deepCopy());
            }
        }
        return extra;
    }
}
