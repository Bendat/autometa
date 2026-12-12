Feature: A helper reads the stub with ready

  The step's text names neither `stub` nor `http`, so nothing makes the stub ready before the step starts. The helper reads
  it through `api.current().ready("stub")`, which waits for it. With the plain read, `api.current().app.stub.url`, this
  feature fails with AM2517 when it runs on its own, because Vitest and Jest give each file its own worker and nothing has
  started the stub yet. In a full run an earlier feature starts it, so the plain read passes there.

  Scenario: The helper waits for the stub
    Then the stand-in cafe has an address
