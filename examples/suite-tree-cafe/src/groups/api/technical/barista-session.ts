import { HTTP } from "@autometa/autometa";
import { registerSecrets } from "@autometa/autometa/env";
import { env, stub, type Env, type Stub } from "../../../tokens";

/**
 * A barista signed in: the token the cafe handed out, kept for the feature file. It signs in once for each feature file
 * (Karate's callonce): `static scope` says so. `create` is awaited before anything reads the session, so the session is built
 * whole and its token is `readonly`.
 */
// #region class
export class BaristaSession {
  static scope = "feature" as const;
  static deps = [env, stub] as const;

  static async create(env: Env, stub: Stub): Promise<BaristaSession> {
    const signIn = HTTP.create({ baseUrl: env.CAFE_URL ?? stub.url, headers: { "api-key": env.CAFE_API_KEY } });
    const signedIn = await signIn.route("auth", "tokens").data({ user: "maya" }).returns<{ token: string }>().post();
    // A token is a credential the env does not declare: register it, so output and reports show ‹BARISTA_TOKEN›.
    registerSecrets({ BARISTA_TOKEN: signedIn.data.token });
    return new BaristaSession(signedIn.data.token);
  }

  private constructor(readonly token: string) {}
}
// #endregion class
