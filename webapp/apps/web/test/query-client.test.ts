import { onlineManager } from "@tanstack/react-query";
import { afterEach, expect, it } from "vitest";
import { createQueryClient } from "@/lib/query-client";

afterEach(() => onlineManager.setOnline(true));

it("fails a save at once while offline and does not send it later", async () => {
  const client = createQueryClient();
  client.mount();
  let sent = 0;
  const save = client.getMutationCache().build(client, {
    mutationFn: async () => {
      sent++;
      throw new Error("offline");
    },
  });
  onlineManager.setOnline(false);
  await expect(save.execute(undefined)).rejects.toThrow("offline");
  onlineManager.setOnline(true);
  await client.resumePausedMutations();
  expect(sent).toBe(1);
  client.unmount();
});
