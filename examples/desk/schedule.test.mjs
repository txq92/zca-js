import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createQueue, send } from "./schedule.mjs";

const groups = [
    { id: "999999999999999999", name: "G1" },
    { id: "222", name: "G2" },
];
const at = Date.now() + 120000;
const draft = {
    ids: groups.map((g) => g.id),
    text: "Test",
    at,
    images: [1, 2].map((width) => ({ src: "data:image/png;base64,AAAA", width, height: 1 })),
};
function setup(t) {
    const dir = mkdtempSync(join(tmpdir(), "desk-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const calls = [];
    const s = {
        groups,
        live: true,
        api: {
            sendMessage: async (body, id, type) => {
                calls.push({ body, id, type });
                return { message: { msgId: 1 }, attachment: [{ msgId: 2 }, { msgId: 3 }] };
            },
        },
    };
    const queue = createQueue(dir);
    const { id } = queue.add("A", draft, groups);
    return { queue, dir, s, calls, id };
}
test("delete cancelled history only for the owner and retain pending jobs after restart", (t) => {
    const { queue, dir, id } = setup(t);
    const pending = queue.add("A", draft, groups);
    queue.cancel("A", id);
    assert.throws(() => queue.deleteSent("B", id));
    queue.deleteSent("A", id);
    assert.deepEqual(createQueue(dir).list("A").map(job => job.id), [pending.id]);
});
test("delete completed history owned by the account, including its album", async (t) => {
    const { queue, dir, id, s } = setup(t);
    assert.throws(() => queue.deleteSent("A", id));
    await queue.tick("A", s, at);
    assert.throws(() => queue.deleteSent("B", id));
    assert.equal(queue.draft("A", id).images.length, 2);
    queue.deleteSent("A", id);
    assert.deepEqual(queue.list("A"), []);
    assert.deepEqual(readdirSync(dir), []);
    assert.deepEqual(createQueue(dir).list("A"), []);
});
test("restore future schedule, send album once per group in order", async (t) => {
    const { dir, s, calls } = setup(t);
    const q = createQueue(dir);
    await q.tick("A", s, at - 1);
    assert.equal(calls.length, 0);
    await Promise.all([q.tick("A", s, at), q.tick("A", s, at)]);
    assert.deepEqual(
        calls.map((c) => c.id),
        draft.ids,
    );
    assert.deepEqual(
        calls[0].body.attachments.map((a) => a.metadata.width),
        [1, 2],
    );
    assert.equal(createQueue(dir).list("A")[0].status, "done");
});
for (const status of ["missed", "cancelled", "offline", "changed"]) {
    test("do not send " + status, async (t) => {
        const { queue, s, calls, id } = setup(t);
        assert.throws(() => queue.cancel("B", id));
        if (status === "cancelled") queue.cancel("A", id);
        if (status === "changed") s.groups = [];
        await queue.tick(status === "offline" ? "B" : "A", s, status === "missed" ? at + 60000 : at);
        assert.equal(queue.list("A")[0].status, status);
        assert.equal(calls.length, 0);
    });
}
test("partial album is not success, no automatic retries", async (t) => {
    const { queue, s } = setup(t);
    s.api.sendMessage = async () => ({ message: { msgId: 1 }, attachment: [{ msgId: 2 }] });
    await queue.tick("A", s, at);
    assert.equal(queue.list("A")[0].status, "uncertain");
    await assert.rejects(send(s, { ...draft, images: Array(21).fill(draft.images[0]) }));
});
test("send 20 photos respecting Zalo's album limit and send the text once", async (t) => {
    const { s, calls } = setup(t);
    s.api.getContext = () => ({ settings: { features: { sharefile: { max_file: 10 } } } });
    s.api.sendMessage = async (body) => {
        calls.push(body);
        return { message: { msgId: 1 }, attachment: body.attachments.map(() => ({ msgId: 2 })) };
    };
    const result = await send(s, { ...draft, ids: [groups[0].id], images: Array(20).fill(draft.images[0]) });
    assert.equal(result.results[0].ok, true);
    assert.deepEqual(
        calls.map((c) => [c.msg, c.attachments.length]),
        [
            ["Test", 10],
            ["", 10],
        ],
    );
});

import { normalizeRule, nextAt } from "./recurrence.js";
const vnTime = (s) => Date.parse(s + ":00+07:00");
test("Vietnam weekdays, midnight, multiple slots and inclusive end", () => {
    const rule = normalizeRule({
        mode: "weekly",
        days: [0, 1, 3],
        times: ["19:15", "00:00"],
        start: "2030-01-06",
        end: "2030-01-08",
    });
    assert.equal(nextAt(rule, vnTime("2030-01-05T23:59")), vnTime("2030-01-06T00:00"));
    assert.equal(nextAt(rule, vnTime("2030-01-06T00:00")), vnTime("2030-01-06T19:15"));
    assert.equal(nextAt(rule, vnTime("2030-01-06T19:15")), vnTime("2030-01-07T00:00"));
    assert.equal(nextAt(rule, vnTime("2030-01-07T19:15")), null);
    const sunday = { ...rule, end: "", days: [0] };
    assert.equal(nextAt(sunday, vnTime("2030-01-06T19:15")), vnTime("2030-01-13T00:00"));
});
test("reject invalid rules", () => {
    const plan = { mode: "weekly", days: [3], times: ["08:00"], start: "2030-01-01" };
    for (const invalid of [
        { days: [] },
        { days: [7] },
        { times: [] },
        { times: ["24:01"] },
        { times: ["08:00", "08:00"] },
        { end: "2029-12-31" },
        { start: "2030-02-30" },
    ])
        assert.throws(() => normalizeRule({ ...plan, ...invalid }));
});
test("daily schedule survives restart, skips downtime and stops after cancellation", async (t) => {
    const { queue, dir, s, calls, id } = setup(t);
    queue.cancel("A", id);
    const start = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const rule = normalizeRule({ mode: "daily", times: ["07:00", "12:00", "21:00"], start });
    const first = nextAt(rule, Date.now());
    const recurring = queue.add("A", { ...draft, at: first, rule }, groups);
    const q = createQueue(dir);
    const current = () => q.list("A").find((j) => j.id === recurring.id);
    await q.tick("A", s, first);
    await q.tick("A", s, first);
    assert.equal(calls.length, 2);
    assert.equal(current().at, vnTime(start + "T12:00"));
    assert.equal(current().last.status, "done");
    await q.tick("B", s, current().at);
    assert.equal(current().last.status, "offline");
    assert.equal(current().at, vnTime(start + "T21:00"));
    await q.tick("A", s, first + 10 * 86400000);
    assert.equal(current().last.status, "missed");
    assert.equal(current().at, vnTime(start + "T12:00") + 10 * 86400000);
    q.cancel("A", recurring.id);
    await q.tick("A", s, current().at);
    assert.equal(current().status, "cancelled");
    assert.equal(calls.length, 2);
});
import { intervalTimes } from "./recurrence.js";
test("inclusive interval and invalid steps", () => {
    const times = intervalTimes("10:00", "20:00", 30);
    assert.equal(times.length, 21);
    assert.equal(times[1], "10:30");
    assert.equal(times.at(-1), "20:00");
    assert.throws(() => intervalTimes("10:00", "20:00", 0));
});
test("replace schedule in place, reject stale edits and reopen complete content after delivery", async (t) => {
    const { queue, id, s, dir } = setup(t);
    const update = { id, at, version: queue.draft("A", id).job.version };
    const body = { ...draft, update, text: "ABC".repeat(100), at: at + 60000 };
    queue.add("A", body, groups);
    assert.equal(queue.list("A").length, 1);
    assert.throws(() => queue.add("A", body, groups));
    assert.throws(() => queue.draft("B", id));
    await queue.tick("A", s, body.at);
    const saved = createQueue(dir).draft("A", id);
    assert.equal(saved.job.status, "done");
    assert.equal(saved.text, body.text);
    assert.deepEqual(saved.images, body.images);
});
