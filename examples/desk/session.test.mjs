import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sessionStore } from "./session.mjs";

function setup(t) {
    const root = mkdtempSync(join(tmpdir(), "desk-session-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const fake = {
        getOwnId: () => "123",
        getContext: () => ({
            imei: "device",
            userAgent: "test",
            language: "vi",
            loginInfo: { viewerkey: "viewer", other: "excluded" },
        }),
        getCookie: () => ({ toJSON: () => ({ cookies: [{ key: "fake", value: "example" }] }) }),
    };
    return { root, fake, store: sessionStore(root), file: join(root, "private", "session.json") };
}

test("a new server can read the login until explicit logout", (t) => {
    const { root, fake, store, file } = setup(t);
    assert.equal(store.read(), null);
    store.save(fake);
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
    const next = sessionStore(root);
    assert.deepEqual(next.read(), {
        owner: "123",
        imei: "device",
        userAgent: "test",
        language: "vi",
        viewerKey: "viewer",
        cookie: [{ key: "fake", value: "example" }],
    });
    next.clear();
    assert.equal(sessionStore(root).read(), null);
});
test("incomplete cookies cannot overwrite the last working session", (t) => {
    const { store, fake } = setup(t);
    store.save(fake);
    const before = store.read();
    assert.throws(() => store.save({ ...fake, getCookie: () => ({ toJSON: () => ({ cookies: [] }) }) }));
    assert.deepEqual(store.read(), before);
});
test("malformed data is rejected and can be cleared", (t) => {
    const { store, file, fake } = setup(t);
    store.save(fake);
    writeFileSync(file, "{}");
    assert.throws(() => store.read());
    store.clear();
    assert.equal(store.read(), null);
});
