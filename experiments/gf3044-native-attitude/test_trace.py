import copy
import json
import tempfile
import unittest
from pathlib import Path

from fixtures import physics, write
from oracle import compare
from trace import Draft202012Validator, SCHEMA, rows


class TraceTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "test.jsonl"
        self.steps = list(physics())

    def read(self, *, cadence="fixed-2ms", source="synthetic"):
        write(self.path, self.steps, "unit test", source, cadence)
        return list(rows(self.path))

    def test_schema_and_full_session(self):
        Draft202012Validator.check_schema(SCHEMA)
        session = self.read()
        self.assertEqual([step["step"] for step in session[1:] if step["landing"]], [2])

    def test_missing_observation(self):
        del self.steps[0]["basis"]
        with self.assertRaisesRegex(ValueError, "basis.*required"):
            self.read()

    def test_non_unit_quaternion(self):
        self.steps[0]["quaternion"] = [0, 0, 0, 2]
        with self.assertRaisesRegex(ValueError, "must have unit length"):
            self.read()

    def test_duplicate_or_nonfinite_json(self):
        original = self.steps[0]["position"]
        self.steps[0]["position"] = [1e39, 0, 0]
        with self.assertRaisesRegex(ValueError, "position"):
            self.read()
        self.steps[0]["position"] = original
        self.read()
        lines = self.path.read_text().splitlines()
        for prefix, message in ((r'"step": 1,', "duplicate"), (r'"extra": NaN,', "non-JSON")):
            self.path.write_text(lines[0] + "\n{" + prefix + lines[1][1:] + "\n")
            with self.assertRaisesRegex(ValueError, message):
                list(rows(self.path))

    def test_landing_and_history(self):
        self.steps[2]["landing"] = False
        with self.assertRaisesRegex(ValueError, "rising edge"):
            self.read()
        self.steps[2]["landing"] = True
        self.steps[2]["was_grounded"] = True
        with self.assertRaisesRegex(ValueError, "previous grounded"):
            self.read()

    def test_one_ms_only_at_native_frame_end(self):
        self.steps = copy.deepcopy(self.steps[:2])
        self.steps[0].update(dt=0.001, sim_ms=1)
        self.steps[1]["sim_ms"] = 3
        with self.assertRaisesRegex(ValueError, "fixed-2ms"):
            self.read()
        with self.assertRaisesRegex(ValueError, "must end its vehicle frame"):
            self.read(cadence="native-ms")
        self.steps[1]["frame"] = 1
        self.assertEqual(len(self.read(cadence="native-ms")), 3)
        self.steps[1]["sim_ms"] = 5
        with self.assertRaisesRegex(ValueError, "advance sim_ms by dt"):
            self.read(cadence="native-ms")

    def test_missing_native_pose_and_proxy_sparse(self):
        self.steps[0]["position"] = None
        with self.assertRaisesRegex(ValueError, "complete vehicle observation"):
            self.read(source="gf3044-live")
        for step in self.steps:
            del step["x86"]
        self.steps[1]["sim_ms"] = self.steps[0]["sim_ms"]
        with self.assertRaisesRegex(ValueError, "must increase"):
            self.read(source="p3563-proxy", cadence="proxy-sparse")
        self.steps[1]["sim_ms"] += 1
        self.assertEqual(len(self.read(source="p3563-proxy", cadence="proxy-sparse")), 7)

    def test_exit_only_capture_preserves_unknown_wheel_heights_and_initial_edge(self):
        self.read()
        header, *samples = map(json.loads, self.path.read_text().splitlines())
        header.update(source="gf3044-live", capture_boundary="integration-exit")
        samples = samples[:4]
        for step in samples:
            step.pop("x86", None)
            step["input_bits"] = None
            for wheel in step["wheels"]:
                wheel["support_height"] = None
        samples[0].update(was_grounded=None, landing=None)
        def check():
            self.path.write_text("\n".join(map(json.dumps, [header, *samples])) + "\n")
            return list(rows(self.path))

        self.assertEqual(len(check()), len(samples) + 1)
        samples[2]["x86"] = self.steps[2]["x86"]
        with self.assertRaisesRegex(ValueError, "no x86 checkpoints"):
            check()

    def test_comparator_signed_zero_and_missing_contact(self):
        sample = compare({"value": -0.0, "n": None}, {"value": 0.0, "n": [0, 0, 1]})
        self.assertEqual(sample["value"]["ulp"], 1)
        self.assertFalse(sample["value"]["exact"])
        self.assertFalse(sample["n"]["exact"])


if __name__ == "__main__":
    unittest.main()
