import { Then } from "#groups/api/bills";

Then("the bills service is called at {string}", (url: string, { http, ensure }) => {
  ensure(http.get("/total").body.url).toBe(url);
});

Then("the bills client asks for {string}", (url: string, { app, ensure }) => {
  ensure(app.billsClient.totalUrl()).toBe(url);
});
