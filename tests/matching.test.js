import test from "node:test";
import assert from "node:assert/strict";
import { scoreMatch } from "../controllers/postController.js";

test("weighted matcher ranks relevant item and location details", () => {
  const lost = {
    title: "Blue Samsung phone",
    description: "blue case with camera crack",
    category: "Electronics",
    location: "Pattambi station",
    date: "2026-12-20",
  };
  const strong = {
    title: "Samsung phone",
    description: "blue case, cracked camera",
    category: "Electronics",
    location: "Pattambi railway station",
    date: "2026-12-21",
  };
  const weak = {
    title: "Keys",
    description: "key ring",
    category: "Keys",
    location: "far away",
    date: "2026-10-01",
  };
  assert.ok(scoreMatch(lost, strong) > scoreMatch(lost, weak));
  assert.ok(scoreMatch(lost, strong) >= 65);
});

test("matcher ignores regex punctuation and produces a bounded score", () => {
  const a = {
    title: "A.+ [phone]",
    description: "unique words",
    location: "Main street",
    category: "Electronics",
    date: "2026-12-20",
  };
  const b = {
    title: "A phone",
    description: "unique words",
    location: "Main street",
    category: "Electronics",
    date: "2026-12-20",
  };
  assert.ok(scoreMatch(a, b) >= 0 && scoreMatch(a, b) <= 100);
});
