import test from "node:test";
import assert from "node:assert/strict";

import { withResourceStack } from "../scripts/classroom-hook-test-runtime.mjs";

test("resource stack closes every allocated hook-test resource in reverse order", async () => {
  const events = [];
  const setupError = new Error("newPage failed");
  const closeError = new Error("page close failed");

  await assert.rejects(
    withResourceStack(async (register) => {
      register("vite", async () => { events.push("vite"); });
      register("browser", async () => { events.push("browser"); });
      register("page", async () => {
        events.push("page");
        throw closeError;
      });
      throw setupError;
    }),
    (error) => {
      assert.equal(error instanceof AggregateError, true);
      assert.deepEqual(error.errors, [setupError, closeError]);
      return true;
    },
  );

  assert.deepEqual(events, ["page", "browser", "vite"]);
});

test("resource stack preserves a falsy primary rejection", async () => {
  const closeError = new Error("close failed");

  await assert.rejects(
    withResourceStack(async (register) => {
      register("vite", async () => { throw closeError; });
      throw null;
    }),
    (error) => {
      assert.equal(error instanceof AggregateError, true);
      assert.deepEqual(error.errors, [null, closeError]);
      return true;
    },
  );
});

test("resource stack rethrows a primary-only failure unchanged", async () => {
  const primaryError = new Error("setup failed");

  await assert.rejects(
    withResourceStack(async () => {
      throw primaryError;
    }),
    (error) => error === primaryError,
  );
});

test("resource stack aggregates a cleanup-only failure", async () => {
  const closeError = new Error("close failed");

  await assert.rejects(
    withResourceStack(async (register) => {
      register("vite", async () => { throw closeError; });
      return "ok";
    }),
    (error) => {
      assert.equal(error instanceof AggregateError, true);
      assert.deepEqual(error.errors, [closeError]);
      return true;
    },
  );
});
