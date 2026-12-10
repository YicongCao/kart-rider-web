import { loadTrack } from "../../tests/support/drift-course";

const { collision } = await loadTrack("village_I01");
for (const [x, z] of [
  [272.643, -564.271], [272.643, -565], [270, -565], [285.3, -565],
  [268, -565], [276, -565], [280, -565], [284, -565], [290, -565],
  [300, -565],
]) {
  for (const y of [33, 31.5, 27, 17.1]) {
    const ground = collision.groundHeight(x, y, z);
    if (ground !== null) console.log(x, z, "y", y, "ground", ground.toFixed(3));
  }
}
