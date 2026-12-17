import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { autoForward } from "./auto-forward.mjs";
import { formatForward } from "./forward.js";

const friends = new Map([
    ["2", "Receiver"],
    ["3", "Other"],
]);
function setup(t) {
    const dir = mkdtempSync(join(tmpdir(), "desk-forward-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const sent = [];
    const create = (owner = "1") =>
        autoForward(
            dir,
            owner,
            () => true,
            (id, item) => sent.push([id, item.text]),
        );
    return { create, sent };
}
const message = () => ({ thread: "4", name: "Source", forwardId: "token", text: "Hello", time: Date.now() });

test("forward only new private text and avoid loops", async (t) => {
    const { create, sent } = setup(t);
    const auto = create();
    await auto.receive(message());
    assert.throws(() => auto.configure("4", friends));
    auto.configure("2", friends);
    for (const patch of [
        { group: true },
        { own: true },
        { thread: "2" },
        { time: 1 },
        { forwardId: undefined },
        { text: formatForward(message()) },
        {},
    ])
        await auto.receive({ ...message(), ...patch });
    assert.deepEqual(sent, [["2", "Hello"]]);
});

test("restore per account, recheck friendship and persist off", async (t) => {
    const { create } = setup(t);
    create().configure("2", friends);
    const other = create("5");
    await other.restore(() => friends);
    assert.equal(other.state().id, undefined);
    const missing = create();
    await missing.restore(() => new Map());
    assert.equal(missing.state().unavailable, true);
    const restored = create();
    await restored.restore(() => friends);
    assert.equal(restored.state().id, "2");
    restored.configure(null);
    const off = create();
    await off.restore(() => friends);
    assert.deepEqual(off.state(), {});
});

test("cancel queued sends when changing recipient or disabling", async (t) => {
    const { create, sent } = setup(t);
    const auto = create();
    auto.configure("2", friends);
    const first = auto.receive(message());
    auto.configure("3", friends);
    await first;
    await auto.receive(message());
    const last = auto.receive(message());
    auto.configure(null);
    await last;
    assert.deepEqual(sent, [["3", "Hello"]]);
});
