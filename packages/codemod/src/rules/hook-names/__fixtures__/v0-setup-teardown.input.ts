import { Setup, Teardown, BeforeFeature, AfterFeature } from "@autometa/runner";

Setup(async () => {
  await startServer();
});

Teardown(async () => {
  await stopServer();
});

BeforeFeature(() => {});
AfterFeature(() => {});
