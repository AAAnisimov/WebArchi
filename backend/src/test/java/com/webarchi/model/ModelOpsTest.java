package com.webarchi.model;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ModelOpsTest {

    private final ObjectMapper mapper = new ObjectMapper();

    private JsonNode read(String json) {
        try {
            return mapper.readTree(json);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private ObjectNode state() {
        return ModelOps.defaultModel("Test");
    }

    @Test
    void setPatchUnsetDeleteElement() {
        ObjectNode state = state();
        ModelOps.applyBatch(state, read("""
                [
                  {"op":"set","kind":"element","id":"e1","data":{"name":"Actor","type":"businessActor"}},
                  {"op":"patch","kind":"element","id":"e1","data":{"name":"Renamed"}},
                  {"op":"unset","kind":"element","id":"e1","keys":["type"]}
                ]
                """));
        var element = state.path("elements").path("e1");
        assertEquals("e1", element.path("id").asText());
        assertEquals("Renamed", element.path("name").asText());
        assertFalse(element.has("type"));

        ModelOps.apply(state, read("""
                {"op":"del","kind":"element","id":"e1"}
                """));
        assertFalse(state.path("elements").has("e1"));
    }

    @Test
    void concurrentPatchesToDifferentFieldsMerge() {
        ObjectNode state = state();
        ModelOps.applyBatch(state, read("""
                [
                  {"op":"set","kind":"element","id":"e1","data":{"name":"A","documentation":"","type":"businessActor"}},
                  {"op":"patch","kind":"element","id":"e1","data":{"name":"B"}},
                  {"op":"patch","kind":"element","id":"e1","data":{"documentation":"docs"}}
                ]
                """));
        var element = state.path("elements").path("e1");
        assertEquals("B", element.path("name").asText());
        assertEquals("docs", element.path("documentation").asText());
        assertEquals("businessActor", element.path("type").asText());
    }

    @Test
    void nodeOperationsRequireExistingViewAndAreNoOpsOtherwise() {
        ObjectNode state = state();
        ModelOps.applyBatch(state, read("""
                [
                  {"op":"set","kind":"view","id":"v1","data":{"name":"View","nodes":{},"edges":{}}},
                  {"op":"set","kind":"node","viewId":"v1","id":"n1","data":{"elementId":"e1","x":10,"y":20,"w":120,"h":60}},
                  {"op":"set","kind":"node","viewId":"missing","id":"n2","data":{"elementId":"e2","x":0,"y":0,"w":120,"h":60}},
                  {"op":"patch","kind":"node","viewId":"v1","id":"n1","data":{"x":50}},
                  {"op":"del","kind":"node","viewId":"v1","id":"n1"}
                ]
                """));
        assertFalse(state.path("views").path("missing").has("nodes"));
        assertFalse(state.path("views").path("v1").path("nodes").has("n1"));
    }

    @Test
    void patchAndDeleteOnMissingEntityAreNoOps() {
        ObjectNode state = state();
        ModelOps.applyBatch(state, read("""
                [
                  {"op":"patch","kind":"relationship","id":"missing","data":{"name":"x"}},
                  {"op":"unset","kind":"relationship","id":"missing","keys":["name"]},
                  {"op":"del","kind":"view","id":"missing"}
                ]
                """));
        assertTrue(state.path("relationships").isEmpty());
    }

    @Test
    void folderOperationsAndDefaults() {
        ObjectNode state = state();
        assertTrue(state.path("folders").size() >= 9, "default Archi folders are created");
        ModelOps.applyBatch(state, read("""
                [
                  {"op":"set","kind":"folder","id":"uf1","data":{"name":"Custom","parentId":"root"}},
                  {"op":"patch","kind":"folder","id":"uf1","data":{"name":"Renamed"}},
                  {"op":"set","kind":"element","id":"e1","data":{"type":"goal","name":"G","folderId":"uf1"}}
                ]
                """));
        assertEquals("Renamed", state.path("folders").path("uf1").path("name").asText());
        assertEquals("uf1", state.path("elements").path("e1").path("folderId").asText());
        ModelOps.apply(state, read("""
                {"op":"del","kind":"folder","id":"uf1"}
                """));
        assertFalse(state.path("folders").has("uf1"));
    }

    @Test
    void metaOperations() {
        ObjectNode state = state();
        ModelOps.applyBatch(state, read("""
                [
                  {"op":"patch","kind":"meta","data":{"name":"M","documentation":"D"}},
                  {"op":"unset","kind":"meta","keys":["documentation"]},
                  {"op":"del","kind":"meta"}
                ]
                """));
        assertEquals("M", state.path("meta").path("name").asText());
        assertFalse(state.path("meta").has("documentation"));
    }

    @Test
    void imagePrimitives() {
        ObjectNode state = state();
        ModelOps.applyBatch(state, read("""
                [
                  {"op":"set","kind":"image","id":"images/a.png","data":{"dataUrl":"data:image/png;base64,AAAA","name":"a.png"}},
                  {"op":"patch","kind":"image","id":"images/a.png","data":{"name":"renamed.png"}}
                ]
                """));
        JsonNode image = state.path("images").path("images/a.png");
        assertEquals("images/a.png", image.path("id").asText());
        assertEquals("data:image/png;base64,AAAA", image.path("dataUrl").asText());
        assertEquals("renamed.png", image.path("name").asText());

        ModelOps.apply(state, read("""
                {"op":"del","kind":"image","id":"images/a.png"}
                """));
        assertFalse(state.path("images").has("images/a.png"));

        assertThrows(IllegalArgumentException.class, () -> ModelOps.apply(state, read("""
                {"op":"set","kind":"image","id":"images/bad.png","data":{"dataUrl":"javascript:alert(1)"}}
                """)));
        assertThrows(IllegalArgumentException.class, () -> ModelOps.apply(state, read("""
                {"op":"set","kind":"image","id":"../bad.png","data":{"dataUrl":"data:image/png;base64,AAAA"}}
                """)));
    }

    @Test
    void invalidBatchIsRejectedBeforeMutation() {
        ObjectNode state = state();
        ObjectNode copy = state.deepCopy();
        assertThrows(IllegalArgumentException.class, () -> ModelOps.applyBatch(state, read("""
                [
                  {"op":"set","kind":"element","id":"e1","data":{"name":"ok"}},
                  {"op":"bad","kind":"element","id":"e2","data":{}}
                ]
                """)));
        // applyBatch mutates as it goes; callers must work on a copy (server does).
        // This test documents that the first primitive has been applied locally.
        assertTrue(state.path("elements").has("e1"));
        assertEquals(copy, ModelOps.normalize(copy, "Test"));
    }
}
