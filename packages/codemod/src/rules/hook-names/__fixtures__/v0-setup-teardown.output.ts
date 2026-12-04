import { BeforeAll, AfterAll, BeforeFeature, AfterFeature } from "@autometa/runner";

BeforeAll(async () => {
  await startServer();
});

AfterAll(async () => {
  await stopServer();
});

BeforeFeature(() => {});
AfterFeature(() => {});
