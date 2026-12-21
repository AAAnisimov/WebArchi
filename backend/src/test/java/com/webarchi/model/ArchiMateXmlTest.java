package com.webarchi.model;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ArchiMateXmlTest {

    private final ObjectMapper mapper = new ObjectMapper();

    private String sampleXml() throws Exception {
        try (InputStream in = getClass().getResourceAsStream("/archimate/sample.archimate")) {
            assertNotNull(in, "sample.archimate fixture");
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    @Test
    void parsesArchiModel() throws Exception {
        ArchiMateXml.ParseResult result = ArchiMateXml.parse(sampleXml(), "Fallback");
        JsonNode model = result.model();

        assertEquals("Sample Model", model.path("meta").path("name").asText());
        assertEquals("11111111-2222-3333-4444-555555555555", model.path("meta").path("id").asText());
        assertEquals("Sample purpose", model.path("meta").path("documentation").asText());

        // folder structure is preserved
        JsonNode folders = model.path("folders");
        assertEquals(5, folders.size());
        assertEquals("Business", folders.path("f-business").path("name").asText());
        assertEquals("business", folders.path("f-business").path("type").asText());
        assertFalse(folders.path("f-business").has("parentId"));
        assertEquals("Actors", folders.path("f-actors").path("name").asText());
        assertEquals("f-business", folders.path("f-actors").path("parentId").asText());
        assertFalse(folders.path("f-actors").has("type"));

        assertEquals(3, model.path("elements").size());
        assertEquals("businessActor", model.path("elements").path("e1").path("type").asText());
        assertEquals("Actor One", model.path("elements").path("e1").path("name").asText());
        assertEquals("f-actors", model.path("elements").path("e1").path("folderId").asText());
        assertEquals("Actor docs", model.path("elements").path("e1").path("documentation").asText());
        assertEquals("team-a", model.path("elements").path("e1").path("properties").path(0).path("value").asText());
        assertEquals("businessRole", model.path("elements").path("e2").path("type").asText());
        assertEquals("f-actors", model.path("elements").path("e2").path("folderId").asText());
        assertEquals("junction", model.path("elements").path("j1").path("type").asText());
        assertEquals("f-other", model.path("elements").path("j1").path("folderId").asText());
        assertEquals("1", model.path("elements").path("j1").path("archiAttrs").path("type").asText());

        // broken relationship dropped, valid one kept
        assertEquals(1, model.path("relationships").size());
        JsonNode rel = model.path("relationships").path("r1");
        assertEquals("association", rel.path("type").asText());
        assertEquals("e1", rel.path("sourceId").asText());
        assertEquals("e2", rel.path("targetId").asText());
        assertEquals("f-relations", rel.path("folderId").asText());
        assertEquals("works with", rel.path("name").asText());
        assertEquals("Rel docs", rel.path("documentation").asText());
        assertEquals("high", rel.path("properties").path(0).path("value").asText());

        // three views: two ArchiMate diagrams and a Sketch view; notes, groups, nested objects and references are preserved
        assertEquals(3, model.path("views").size());
        JsonNode view = model.path("views").path("v1");
        assertEquals("Main View", view.path("name").asText());
        assertEquals("organization", view.path("viewpoint").asText());
        assertEquals("f-views", view.path("folderId").asText());
        assertEquals("View docs", view.path("documentation").asText());
        assertEquals(7, view.path("nodes").size());
        assertEquals(2, view.path("edges").size());

        JsonNode n1 = view.path("nodes").path("n1");
        assertEquals("e1", n1.path("elementId").asText());
        assertEquals(10, n1.path("x").asInt());
        assertEquals(20, n1.path("y").asInt());
        assertEquals(120, n1.path("w").asInt());
        assertEquals(60, n1.path("h").asInt());
        // style attributes are normalized to top-level fields
        assertEquals("#abc123", n1.path("fillColor").asText());
        assertEquals("#445566", n1.path("lineColor").asText());
        assertEquals(2, n1.path("lineWidth").asInt());
        assertEquals("#222222", n1.path("fontColor").asText());
        assertEquals(180, n1.path("alpha").asInt());
        assertEquals(2, n1.path("textAlignment").asInt());
        assertFalse(n1.path("archiAttrs").has("textAlignment"));
        assertEquals("1|Arial|14.0|0|WINDOWS|1|0|0|0|0|0|0|0|0|1|0|0|0|0|Arial",
                n1.path("archiAttrs").path("font").asText());
        assertFalse(n1.path("archiAttrs").has("lineWidth"));
        assertFalse(n1.path("archiAttrs").has("fontColor"));
        assertFalse(n1.path("archiAttrs").has("alpha"));

        // default size when bounds are missing
        JsonNode n2 = view.path("nodes").path("n2");
        assertEquals(160, n2.path("w").asInt());
        assertEquals(76, n2.path("h").asInt());
        assertEquals("#ffeeaa", n2.path("fillColor").asText());

        // group keeps its bounds; children are stored with absolute coordinates and a parent link
        JsonNode group = view.path("nodes").path("g1");
        assertEquals("group", group.path("kind").asText());
        assertEquals("Group", group.path("name").asText());
        assertEquals(300, group.path("x").asInt());
        assertEquals(100, group.path("y").asInt());
        assertEquals(300, group.path("w").asInt());
        assertEquals(200, group.path("h").asInt());

        JsonNode n3 = view.path("nodes").path("n3");
        assertEquals(320, n3.path("x").asInt());
        assertEquals(130, n3.path("y").asInt());
        assertEquals("g1", n3.path("parentId").asText());

        // nested diagram objects are flattened relative to their parent node
        JsonNode n4 = view.path("nodes").path("n4");
        assertEquals(210, n4.path("x").asInt());
        assertEquals(28, n4.path("y").asInt());
        assertEquals(80, n4.path("w").asInt());
        assertEquals(30, n4.path("h").asInt());
        assertEquals("n2", n4.path("parentId").asText());

        // note content and diagram reference
        JsonNode note = view.path("nodes").path("note1");
        assertEquals("note", note.path("kind").asText());
        assertEquals("Ignored note", note.path("text").asText());
        assertEquals(500, note.path("x").asInt());
        assertEquals(400, note.path("y").asInt());

        JsonNode reference = view.path("nodes").path("ref1");
        assertEquals("reference", reference.path("kind").asText());
        assertEquals("v2", reference.path("referencedViewId").asText());

        // diagram-only connection without a model relationship is preserved
        JsonNode diagramOnly = view.path("edges").path("c2");
        assertFalse(diagramOnly.has("relationshipId"));
        assertEquals("note1", diagramOnly.path("sourceNodeId").asText());
        assertEquals("n1", diagramOnly.path("targetNodeId").asText());

        JsonNode edge = view.path("edges").path("c1");
        assertEquals("r1", edge.path("relationshipId").asText());
        assertEquals("n1", edge.path("sourceNodeId").asText());
        assertEquals("n2", edge.path("targetNodeId").asText());
        assertEquals("#ff0000", edge.path("lineColor").asText());
        assertEquals(3, edge.path("lineWidth").asInt());
        assertEquals("#00ff00", edge.path("fontColor").asText());
        assertEquals(1, edge.path("textAlignment").asInt());
        assertEquals("1|Arial|10.0|0|WINDOWS|1|0|0|0|0|0|0|0|0|1|0|0|0|0|Arial",
                edge.path("archiAttrs").path("font").asText());
        assertFalse(edge.path("archiAttrs").has("lineColor"));
        assertFalse(edge.path("archiAttrs").has("lineWidth"));
        // Archi relative bendpoint -> absolute point between source/target centers
        assertEquals(340.0, edge.path("bendpoints").path(0).path("x").asDouble());
        assertEquals(94.0, edge.path("bendpoints").path(0).path("y").asDouble());
        // raw relative bendpoint is preserved for exact round-trip
        assertEquals(150, edge.path("archiBendpoints").path(0).path("startX").asInt());
        assertEquals(40, edge.path("archiBendpoints").path(0).path("endY").asInt());

        // Sketch view is imported with sticky notes and actors
        JsonNode sketchView = model.path("views").path("s1");
        assertEquals("sketch", sketchView.path("kind").asText());
        assertEquals("2", sketchView.path("archiAttrs").path("background").asText());
        assertEquals(2, sketchView.path("nodes").size());
        JsonNode sticky = sketchView.path("nodes").path("st1");
        assertEquals("sticky", sticky.path("kind").asText());
        assertEquals("Sketch note", sticky.path("text").asText());
        assertEquals("#ffff88", sticky.path("fillColor").asText());
        assertEquals(10, sticky.path("x").asInt());
        assertEquals(20, sticky.path("y").asInt());
        assertEquals(160, sticky.path("w").asInt());
        assertEquals(100, sticky.path("h").asInt());
        JsonNode sketchActor = sketchView.path("nodes").path("sa1");
        assertEquals("sketchActor", sketchActor.path("kind").asText());
        assertEquals("Person", sketchActor.path("name").asText());
        assertEquals("#ffcc99", sketchActor.path("fillColor").asText());
        assertEquals(220, sketchActor.path("x").asInt());
        assertEquals(120, sketchActor.path("h").asInt());

        assertTrue(result.warnings().stream().anyMatch(w -> w.contains("Sketch")), "unsupported sketch child warning");
        assertTrue(result.warnings().stream().anyMatch(w -> w.contains("пропущена")), "broken relation warning");
    }

    @Test
    void exportRoundTripKeepsModel() throws Exception {
        ArchiMateXml.ParseResult parsed = ArchiMateXml.parse(sampleXml(), "Fallback");
        byte[] xml = ArchiMateXml.write(parsed.model());
        String text = new String(xml, StandardCharsets.UTF_8);

        assertTrue(text.contains("<archimate:model"));
        assertTrue(text.contains("xmlns:archimate=\"http://www.archimatetool.com/archimate\""));
        assertTrue(text.contains("xsi:type=\"archimate:BusinessActor\""));
        assertTrue(text.contains("xsi:type=\"archimate:AssociationRelationship\""));
        assertTrue(text.contains("xsi:type=\"archimate:ArchimateDiagramModel\""));
        assertTrue(text.contains("archimateRelationship=\"r1\""));
        assertTrue(text.contains("targetConnections=\"c1\""));
        assertTrue(text.contains("<purpose>Sample purpose</purpose>"));
        assertTrue(text.contains("type=\"business\""), "folder type exported");
        assertTrue(text.contains("name=\"Actors\""), "nested folder exported");
        assertFalse(text.contains("folderId"), "internal folderId is not serialized as an attribute");
        assertTrue(text.contains("Ignored note"), "note content exported");
        assertTrue(text.contains("xsi:type=\"archimate:Note\""), "note element exported");
        assertTrue(text.contains("xsi:type=\"archimate:Group\""), "group element exported");
        assertTrue(text.contains("xsi:type=\"archimate:DiagramModelReference\""), "diagram reference exported");
        assertTrue(text.contains("model=\"v2\""), "reference target exported");
        assertTrue(text.contains("<sourceConnection id=\"c2\" source=\"note1\" target=\"n1\" xsi:type=\"archimate:Connection\"/>"),
                "diagram-only connection has no archimateRelationship");
        assertTrue(text.contains("fillColor=\"#abc123\""), "node fill color exported");
        assertTrue(text.contains("fontColor=\"#222222\""), "node font color exported");
        assertTrue(text.contains("alpha=\"180\""), "node alpha exported");
        assertTrue(text.contains("lineColor=\"#ff0000\""), "connection line color exported");
        assertTrue(text.contains("lineWidth=\"3\""), "connection line width exported");
        assertTrue(text.contains("fontColor=\"#00ff00\""), "connection font color exported");
        assertTrue(text.contains("xsi:type=\"archimate:SketchModel\""), "sketch view exported");
        assertTrue(text.contains("xsi:type=\"archimate:SketchModelSticky\""), "sticky exported");
        assertTrue(text.contains("xsi:type=\"archimate:SketchModelActor\""), "sketch actor exported");
        assertTrue(text.contains("Sketch note"), "sticky content exported");
        assertTrue(text.contains("background=\"2\""), "sketch background attr exported");
        assertTrue(text.contains("viewpoint=\"organization\""), "modern viewpoint exported");
        assertTrue(text.contains("font=\"1|Arial|14.0|0|WINDOWS|1|0|0|0|0|0|0|0|0|1|0|0|0|0|Arial\""),
                "node raw font preserved");
        assertTrue(text.contains("font=\"1|Arial|10.0|0|WINDOWS|1|0|0|0|0|0|0|0|0|1|0|0|0|0|Arial\""),
                "connection raw font preserved");

        ArchiMateXml.ParseResult reparsed = ArchiMateXml.parse(text, "Fallback");
        JsonNode first = parsed.model().deepCopy();
        JsonNode second = reparsed.model();

        // timestamps/ids are stable; compare the whole model structurally
        assertEquals(first, second);
    }

    @Test
    void editedBendpointsAreExportedAsRelativeDimensions() throws Exception {
        ArchiMateXml.ParseResult parsed = ArchiMateXml.parse(sampleXml(), "Fallback");
        ObjectNode model = parsed.model();
        ObjectNode edge = (ObjectNode) model.path("views").path("v1").path("edges").path("c1");
        // replace the absolute point; raw relative values are now stale and must not be used
        var points = mapper.createArrayNode();
        var point = points.addObject();
        point.put("x", 400);
        point.put("y", 150);
        edge.set("bendpoints", points);

        String exported = new String(ArchiMateXml.write(model), StandardCharsets.UTF_8);
        // source n1 center = (70, 50); target n2 center = (280, 58); weight 0.5 -> base (175, 54)
        assertTrue(exported.contains("<bendpoint endX=\"225\" endY=\"96\" startX=\"225\" startY=\"96\"/>"), exported);

        ArchiMateXml.ParseResult reparsed = ArchiMateXml.parse(exported, "Fallback");
        JsonNode newEdge = reparsed.model().path("views").path("v1").path("edges").path("c1");
        assertEquals(400.0, newEdge.path("bendpoints").path(0).path("x").asDouble());
        assertEquals(150.0, newEdge.path("bendpoints").path(0).path("y").asDouble());

        // second export uses the fresh raw values consistently
        String exportedAgain = new String(ArchiMateXml.write(reparsed.model()), StandardCharsets.UTF_8);
        assertTrue(exportedAgain.contains("<bendpoint endX=\"225\" endY=\"96\" startX=\"225\" startY=\"96\"/>"));
    }

    @Test
    void fontOverridesExportAsSwtFontData() throws Exception {
        ArchiMateXml.ParseResult result = ArchiMateXml.parse(sampleXml(), "Fallback");
        ObjectNode model = (ObjectNode) result.model();
        ObjectNode view = (ObjectNode) model.path("views").path("v1");
        ObjectNode n1 = (ObjectNode) view.path("nodes").path("n1");
        n1.put("fontSize", 18);
        n1.put("fontBold", true);
        n1.put("fontItalic", true);
        n1.put("fontFamily", "Georgia");
        n1.put("textAlignment", 4);
        ObjectNode c1 = (ObjectNode) view.path("edges").path("c1");
        c1.put("fontSize", 9);
        c1.put("fontBold", false);

        byte[] bytes = ArchiMateXml.write(model);
        String text = new String(bytes, StandardCharsets.UTF_8);
        assertTrue(text.contains("font=\"1|Georgia|18|3|GTK|1|\""), "node font override exported");
        assertTrue(text.contains("textAlignment=\"4\""), "node text alignment override exported");
        assertTrue(text.contains("font=\"1|Arial|9|0|GTK|1|\""), "connection font override exported");
        assertFalse(text.contains("font=\"1|Arial|14.0|0|WINDOWS|1|"), "raw font replaced by override");

        ArchiMateXml.ParseResult reparsed = ArchiMateXml.parse(text, "Fallback");
        JsonNode n1After = reparsed.model().path("views").path("v1").path("nodes").path("n1");
        assertEquals("1|Georgia|18|3|GTK|1|", n1After.path("archiAttrs").path("font").asText());
        assertEquals(4, n1After.path("textAlignment").asInt());
        assertFalse(n1After.has("fontSize"), "override is stored in the Archi font attribute after re-import");
        JsonNode c1After = reparsed.model().path("views").path("v1").path("edges").path("c1");
        assertEquals("1|Arial|9|0|GTK|1|", c1After.path("archiAttrs").path("font").asText());
    }

    @Test
    void importsAndExportsZipArchivesWithImages() throws Exception {
        String xml = """
                <?xml version="1.0" encoding="UTF-8"?>
                <archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                    xmlns:archimate="http://www.archimatetool.com/archimate"
                    name="Image Model" id="img-model" version="5.0.2">
                  <folder name="Views" id="f1" type="diagrams">
                    <element xsi:type="archimate:ArchimateDiagramModel" id="v1" name="Images">
                      <child xsi:type="archimate:DiagramModelImage" id="i1" imagePath="images/pic.png">
                        <bounds x="10" y="20" width="120" height="80"/>
                      </child>
                    </element>
                  </folder>
                </archimate:model>
                """;
        byte[] png = new byte[]{(byte) 0x89, 'P', 'N', 'G', 1, 2, 3, 4};
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(buffer)) {
            zos.putNextEntry(new ZipEntry("model.xml"));
            zos.write(xml.getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();
            zos.putNextEntry(new ZipEntry("images/pic.png"));
            zos.write(png);
            zos.closeEntry();
        }

        ArchiMateXml.ParseResult result = ArchiMateXml.parseFile(buffer.toByteArray(), "Fallback");
        JsonNode node = result.model().path("views").path("v1").path("nodes").path("i1");
        assertEquals("image", node.path("kind").asText());
        assertEquals("images/pic.png", node.path("imagePath").asText());
        assertEquals(120, node.path("w").asInt());
        assertEquals(80, node.path("h").asInt());
        String dataUrl = result.model().path("images").path("images/pic.png").path("dataUrl").asText();
        assertTrue(dataUrl.startsWith("data:image/png;base64,"), "image data URL imported");

        byte[] exported = ArchiMateXml.writeFile(result.model());
        assertTrue(exported.length > 2 && exported[0] == 'P' && exported[1] == 'K', "export is a zip archive");
        Map<String, byte[]> entries = new HashMap<>();
        String modelXml;
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(exported))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entries.put(entry.getName(), zis.readAllBytes());
            }
        }
        assertTrue(entries.containsKey("model.xml"), "archive contains model.xml");
        assertTrue(entries.containsKey("images/pic.png"), "archive contains image entry");
        modelXml = new String(entries.get("model.xml"), StandardCharsets.UTF_8);
        assertTrue(modelXml.contains("xsi:type=\"archimate:DiagramModelImage\""), "image node exported");
        assertTrue(modelXml.contains("imagePath=\"images/pic.png\""), "imagePath exported");
        assertTrue(java.util.Arrays.equals(png, entries.get("images/pic.png")), "image bytes preserved");

        ArchiMateXml.ParseResult reparsed = ArchiMateXml.parseFile(exported, "Fallback");
        assertEquals("image", reparsed.model().path("views").path("v1").path("nodes").path("i1").path("kind").asText());
        assertEquals(dataUrl, reparsed.model().path("images").path("images/pic.png").path("dataUrl").asText());
    }

    @Test
    void parsesLegacyArchiFiles() {
        String legacy = """
                <?xml version="1.0" encoding="UTF-8"?>
                <archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="Legacy" id="m1" version="2.6.0">
                  <folder name="Business" id="f1" type="business">
                    <element xsi:type="archimate:BusinessActor" id="a1" name="Actor"/>
                    <element xsi:type="archimate:BusinessRole" id="a2" name="Role"/>
                    <element xsi:type="archimate:AndJunction" id="j1"/>
                    <element xsi:type="archimate:BusinessActivity" id="p1" name="Activity"/>
                  </folder>
                  <folder name="Relations" id="f2" type="relations">
                    <element xsi:type="archimate:UsedByRelationship" id="r1" source="a1" target="a2"/>
                    <element xsi:type="archimate:RealisationRelationship" id="r2" source="a2" target="p1"/>
                  </folder>
                  <folder name="Views" id="f3" type="diagrams">
                    <element xsi:type="archimate:ArchimateDiagramModel" id="v1" name="V">
                      <child xsi:type="archimate:DiagramObject" id="n1" archimateElement="a1">
                        <bounds x="0" y="0"/>
                        <sourceConnection xsi:type="archimate:Connection" id="c1" source="n1" target="n2" relationship="r1"/>
                      </child>
                      <child xsi:type="archimate:DiagramObject" id="n2" archimateElement="a2" targetConnections="c1">
                        <bounds x="10" y="10"/>
                      </child>
                    </element>
                  </folder>
                </archimate:model>
                """;
        ArchiMateXml.ParseResult result = ArchiMateXml.parse(legacy, "Fallback");
        JsonNode model = result.model();
        assertEquals("junction", model.path("elements").path("j1").path("type").asText());
        assertEquals("businessProcess", model.path("elements").path("p1").path("type").asText());
        assertEquals("serving", model.path("relationships").path("r1").path("type").asText());
        assertEquals("realization", model.path("relationships").path("r2").path("type").asText());
        assertEquals(1, model.path("views").path("v1").path("edges").size());
        assertEquals("r1", model.path("views").path("v1").path("edges").path("c1").path("relationshipId").asText());
        assertEquals("2.6.0", model.path("meta").path("version").asText());
    }

    @Test
    void rejectsNonArchiAndDoctype() {
        assertThrows(IllegalArgumentException.class, () -> ArchiMateXml.parse("<root/>", "x"));
        String xxe = """
                <?xml version="1.0"?>
                <!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
                <archimate:model xmlns:archimate="http://www.archimatetool.com/archimate" name="&xxe;" id="m"/>
                """;
        assertThrows(IllegalArgumentException.class, () -> ArchiMateXml.parse(xxe, "x"));
    }

    @Test
    void exportsUnknownAttributesAndElementTypes() {
        ObjectNode state = ModelOps.defaultModel("Custom");
        ObjectNode elements = (ObjectNode) state.path("elements");
        ObjectNode custom = elements.putObject("x1");
        custom.put("id", "x1");
        custom.put("type", "customThing");
        custom.put("name", "Custom");
        ObjectNode views = (ObjectNode) state.path("views");
        views.putObject("v1").put("id", "v1").put("name", "View");
        ((ObjectNode) views.path("v1")).putObject("nodes");
        ((ObjectNode) views.path("v1")).putObject("edges");

        byte[] xml = ArchiMateXml.write(state);
        String text = new String(xml, StandardCharsets.UTF_8);
        assertTrue(text.contains("xsi:type=\"archimate:CustomThing\""));

        ArchiMateXml.ParseResult parsed = ArchiMateXml.parse(text, "fallback");
        assertEquals("customThing", parsed.model().path("elements").path("x1").path("type").asText());
    }
}
