// What users do (UI-B has the first form of `act`: a name and what the participant does). The `will` chain and the
// shorthands come with UI-C.
import { act } from "@autometa/playwright/ui";
import { SignInPage } from "./customer";

/** A role's saved sign-in: run once per worker per role, then reused. The name is what the report shows. */
export const signInAs = (email: string, password: string) =>
  act("sign in", async (me) => {
    await me.page.goto(SignInPage.path);
    const form = me.on(SignInPage).form;
    await form.email.fill(email);
    await form.password.fill(password);
    await form.submit.click();
  });
