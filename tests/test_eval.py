import json
import re
import unittest

from veil.evaluate import report, run


class EchoAI:
    """Answers by repeating the people it was told about, like a real reply would."""

    def __init__(self):
        self.seen = []

    def chat(self, messages, system=None):
        text = messages[-1]["content"]
        self.seen.append(text)
        people = re.findall(r"\b[A-Z][a-z]+ [A-Z][a-z]+\b", text)
        return "Summary for " + ", ".join(dict.fromkeys(people)) + "."


class FairJudge:
    """Scores both answers the same, so every task should come out 'Same'."""

    def chat(self, messages, system=None):
        return json.dumps({"score_a": 4, "score_b": 4, "better": "Same", "why": "Equivalent."})


class EvalTests(unittest.TestCase):
    def test_round_trip_and_pass(self):
        ai = EchoAI()
        summary = run(ai, FairJudge(), seed=7, log=lambda *_: None)
        self.assertTrue(summary["passed"], report(summary))
        self.assertEqual(summary["ok"], 5)
        t1 = summary["results"][0]
        self.assertIn("Sarah Tan", t1["on"])          # real name restored in the ON answer
        self.assertNotIn("Sarah", t1["masked"])        # but the AI never saw it
        self.assertEqual(summary["results"][4]["known_leaks"], ["Tan"])  # 'Tan & Co', a documented limit

    def test_worse_answers_fail(self):
        class PreferB:
            """Always says answer B is much better: about half the tasks then go against pii-veil."""
            def chat(self, messages, system=None):
                return json.dumps({"score_a": 2, "score_b": 5, "better": "B", "why": "x"})
        summary = run(EchoAI(), PreferB(), seed=1, log=lambda *_: None)
        self.assertLess(summary["ok"], 5)


if __name__ == "__main__":
    unittest.main()
