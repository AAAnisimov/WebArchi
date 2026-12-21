package com.webarchi.model;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Applies collaborative primitive operations to the JSON model state.
 *
 * The same deterministic semantics are implemented on the client. A batch is applied
 * atomically: all primitives are validated and applied to a copy first, and only then
 * the state is replaced.
 *
 * Primitive shape:
 *   { op: "set" | "patch" | "unset" | "del",
 *     kind: "meta" | "element" | "relationship" | "view" | "node" | "edge",
 *     id: "...",           // ignored for meta
 *     viewId: "...",       // required for node / edge
 *     data: { ... },       // set / patch
 *     keys: [ "...", ... ] // unset
 *   }
 */
public final class ModelOps {

    private static final Set<String> OPS = Set.of("set", "patch", "unset", "del");
    private static final Set<String> KINDS = Set.of("meta", "folder", "element", "relationship", "view", "node", "edge", "image");
    private static final Pattern IMAGE_DATA_URL =
            Pattern.compile("^data:image/(png|jpeg|jpg|gif|webp|svg\\+xml);base64,[A-Za-z0-9+/=]+$");
    private static final int MAX_IMAGE_DATA_URL = 8_000_000;
    private static final ObjectMapper MAPPER = new ObjectMapper();

    /** Standard Archi folder types and names (FolderType enum in Archi). */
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

    private ModelOps() {
    }

    public static ObjectNode defaultModel(String name) {
        ObjectNode model = MAPPER.createObjectNode();
        ObjectNode meta = model.putObject("meta");
        meta.put("name", name == null ? "Новая модель" : name);
        meta.put("version", "1.0");
        meta.put("documentation", "");
        ObjectNode folders = model.putObject("folders");
        for (String[] spec : DEFAULT_FOLDERS) {
            String id = java.util.UUID.randomUUID().toString();
            ObjectNode folder = folders.putObject(id);
            folder.put("id", id);
            folder.put("name", spec[1]);
            folder.put("type", spec[0]);
        }
        model.putObject("elements");
        model.putObject("relationships");
        model.putObject("views");
        return model;
    }

    public static ObjectNode normalize(JsonNode source, String fallbackName) {
        ObjectNode model;
        if (source != null && source.isObject()) {
            model = ((ObjectNode) source).deepCopy();
        } else {
            return defaultModel(fallbackName);
        }
        if (!model.path("meta").isObject()) {
            model.set("meta", defaultModel(fallbackName).path("meta"));
        }
        if (!model.path("folders").isObject()) {
            model.putObject("folders");
        }
        if (!model.path("elements").isObject()) {
            model.putObject("elements");
        }
        if (!model.path("relationships").isObject()) {
            model.putObject("relationships");
        }
        if (!model.path("views").isObject()) {
            model.putObject("views");
        }
        return model;
    }

    public static void applyBatch(ObjectNode state, JsonNode primitives) {
        if (primitives == null || !primitives.isArray()) {
            throw new IllegalArgumentException("primitives must be an array");
        }
        if (primitives.size() > 5000) {
            throw new IllegalArgumentException("Batch is too large");
        }
        for (JsonNode primitive : primitives) {
            apply(state, primitive);
        }
    }

    public static void apply(ObjectNode state, JsonNode primitive) {
        if (primitive == null || !primitive.isObject()) {
            throw new IllegalArgumentException("primitive must be an object");
        }
        String op = text(primitive, "op");
        String kind = text(primitive, "kind");
        if (!OPS.contains(op)) {
            throw new IllegalArgumentException("Unknown op: " + op);
        }
        if (!KINDS.contains(kind)) {
            throw new IllegalArgumentException("Unknown kind: " + kind);
        }
        if ("meta".equals(kind)) {
            applyMeta(state, op, primitive);
            return;
        }

        String id = text(primitive, "id");
        if (id == null || id.isEmpty() || id.length() > 128) {
            throw new IllegalArgumentException("Invalid id");
        }

        switch (kind) {
            case "folder" -> applyEntity(container(state, "folders"), op, id, primitive, true);
            case "element" -> applyEntity(container(state, "elements"), op, id, primitive, true);
            case "relationship" -> applyEntity(container(state, "relationships"), op, id, primitive, true);
            case "view" -> {
                ObjectNode views = container(state, "views");
                applyEntity(views, op, id, primitive, true);
                JsonNode view = views.path(id);
                if (view.isObject()) {
                    ObjectNode viewNode = (ObjectNode) view;
                    if (!viewNode.path("nodes").isObject()) {
                        viewNode.putObject("nodes");
                    }
                    if (!viewNode.path("edges").isObject()) {
                        viewNode.putObject("edges");
                    }
                }
            }
            case "image" -> applyImage(state, op, id, primitive);
            case "node", "edge" -> {
                String viewId = text(primitive, "viewId");
                if (viewId == null || viewId.isEmpty()) {
                    throw new IllegalArgumentException("viewId is required for " + kind);
                }
                JsonNode view = state.path("views").path(viewId);
                if (!view.isObject()) {
                    // The view was removed concurrently: the operation becomes a no-op.
                    return;
                }
                ObjectNode viewNode = (ObjectNode) view;
                String plural = "node".equals(kind) ? "nodes" : "edges";
                if (!viewNode.path(plural).isObject()) {
                    viewNode.putObject(plural);
                }
                applyEntity((ObjectNode) viewNode.path(plural), op, id, primitive, true);
            }
            default -> throw new IllegalArgumentException("Unknown kind: " + kind);
        }
    }

    private static void applyImage(ObjectNode state, String op, String id, JsonNode primitive) {
        if (!id.startsWith("images/") || id.contains("..") || id.contains("\\")) {
            throw new IllegalArgumentException("Некорректный путь изображения");
        }
        if ("set".equals(op) || "patch".equals(op)) {
            ObjectNode data = dataObject(primitive);
            if (data.has("dataUrl")) {
                validateImageDataUrl(data.path("dataUrl").asText(""));
            } else if ("set".equals(op)) {
                throw new IllegalArgumentException("Не указаны данные изображения");
            }
        }
        applyEntity(container(state, "images"), op, id, primitive, true);
    }

    private static void validateImageDataUrl(String dataUrl) {
        if (dataUrl == null || dataUrl.length() > MAX_IMAGE_DATA_URL
                || !IMAGE_DATA_URL.matcher(dataUrl).matches()) {
            throw new IllegalArgumentException(
                    "Некорректное изображение (допустимы PNG, JPEG, GIF, WebP, SVG в base64 до ~6 МБ)");
        }
    }

    private static void applyMeta(ObjectNode state, String op, JsonNode primitive) {
        if ("del".equals(op)) {
            return;
        }
        ObjectNode meta;
        if (!state.path("meta").isObject()) {
            meta = state.putObject("meta");
        } else {
            meta = (ObjectNode) state.path("meta");
        }
        if ("set".equals(op)) {
            ObjectNode data = dataObject(primitive);
            meta.removeAll();
            data.fields().forEachRemaining(e -> meta.set(e.getKey(), e.getValue().deepCopy()));
        } else if ("patch".equals(op)) {
            merge(meta, dataObject(primitive));
        } else if ("unset".equals(op)) {
            for (String key : keys(primitive)) {
                meta.remove(key);
            }
        }
    }

    private static ObjectNode container(ObjectNode state, String name) {
        JsonNode node = state.path(name);
        if (!node.isObject()) {
            return state.putObject(name);
        }
        return (ObjectNode) node;
    }

    private static void applyEntity(ObjectNode container, String op, String id, JsonNode primitive, boolean addId) {
        switch (op) {
            case "set" -> {
                ObjectNode data = dataObject(primitive);
                ObjectNode entity = data.deepCopy();
                if (addId) {
                    entity.put("id", id);
                }
                container.set(id, entity);
            }
            case "patch" -> {
                JsonNode existing = container.path(id);
                if (existing.isObject()) {
                    merge((ObjectNode) existing, dataObject(primitive));
                }
            }
            case "unset" -> {
                JsonNode existing = container.path(id);
                if (existing.isObject()) {
                    ObjectNode entity = (ObjectNode) existing;
                    for (String key : keys(primitive)) {
                        if (!"id".equals(key)) {
                            entity.remove(key);
                        }
                    }
                }
            }
            case "del" -> container.remove(id);
            default -> throw new IllegalArgumentException("Unknown op: " + op);
        }
    }

    private static void merge(ObjectNode target, ObjectNode patch) {
        patch.fields().forEachRemaining(e -> {
            if (!"id".equals(e.getKey())) {
                target.set(e.getKey(), e.getValue().deepCopy());
            }
        });
    }

    private static ObjectNode dataObject(JsonNode primitive) {
        JsonNode data = primitive.get("data");
        if (data == null || !data.isObject()) {
            throw new IllegalArgumentException("data must be an object");
        }
        return (ObjectNode) data;
    }

    private static List<String> keys(JsonNode primitive) {
        JsonNode keys = primitive.get("keys");
        if (keys == null || !keys.isArray()) {
            throw new IllegalArgumentException("keys must be an array");
        }
        if (keys.size() > 500) {
            throw new IllegalArgumentException("Too many keys");
        }
        ArrayNode array = (ArrayNode) keys;
        List<String> result = new java.util.ArrayList<>();
        for (JsonNode key : array) {
            if (!key.isTextual() || key.asText().isEmpty() || key.asText().length() > 128) {
                throw new IllegalArgumentException("Invalid key");
            }
            result.add(key.asText());
        }
        return result;
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.isTextual()) {
            throw new IllegalArgumentException(field + " must be a string");
        }
        return value.asText();
    }
}
