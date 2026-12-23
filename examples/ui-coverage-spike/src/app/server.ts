// THROWAWAY spike: a tiny made-up shop ("Fern & Pot") served on 127.0.0.1 only. Multi-page, with one client-side route
// change (check out uses history.pushState) and one disclosure (Filters) whose contents are hidden until opened.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const PLANTS = [
  { slug: "fern", name: "Boston fern", price: 12 },
  { slug: "cactus", name: "Barrel cactus", price: 9 },
  { slug: "palm", name: "Parlour palm", price: 18 },
];

const nav = `
<header>
  <nav aria-label="Main">
    <a href="/">Home</a>
    <a href="/plants">Plants</a>
    <a href="/basket">Basket</a>
    <a href="/account">Account</a>
    <a href="/help">Help</a>
  </nav>
</header>`;

const layout = (title: string, body: string, script = ""): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title} - Fern &amp; Pot</title></head>
<body>${nav}<main><h1>${title}</h1>${body}</main>
<script>
const basket = () => JSON.parse(sessionStorage.getItem("basket") ?? "[]");
const add = (slug) => { sessionStorage.setItem("basket", JSON.stringify([...basket(), slug])); document.querySelector("#count").textContent = String(basket().length); };
</script>
<p>Items in basket: <span id="count"></span></p>
<script>document.querySelector("#count").textContent = String(basket().length);</script>
${script}
</body></html>`;

const pages: Record<string, () => string> = {
  "/": () =>
    layout(
      "Fern & Pot",
      `<form role="search" onsubmit="event.preventDefault(); location.href='/plants?q=' + encodeURIComponent(this.q.value)">
         <label>Search plants <input name="q" type="search"></label>
         <button type="submit">Search</button>
       </form>
       <a href="/offers">Spring offers</a>`
    ),
  "/plants": () =>
    layout(
      "All plants",
      `<button type="button" aria-expanded="false" aria-controls="filters"
         onclick="const p=document.getElementById('filters'); p.hidden=!p.hidden; this.setAttribute('aria-expanded', String(!p.hidden))">Filters</button>
       <div id="filters" hidden>
         <label><input type="checkbox" name="pet-safe"> Pet safe</label>
         <label><input type="checkbox" name="low-light"> Low light</label>
       </div>
       <ul>${PLANTS.map(
         (p) => `<li><a href="/plants/${p.slug}">${p.name}</a> £${p.price}
                 <button type="button" onclick="add('${p.slug}')">Add to basket</button></li>`
       ).join("")}</ul>`
    ),
  "/basket": () =>
    layout(
      "Basket",
      `<ul id="items"></ul>
       <button type="button" id="checkout">Check out</button>
       <a href="/plants">Continue shopping</a>`,
      `<script>
         const render = () => {
           if (location.pathname === "/basket/confirm") {
             document.querySelector("main").innerHTML = "<h1>Order confirmed</h1><a href='/'>Back to the shop</a>";
             document.title = "Order confirmed - Fern & Pot";
             return;
           }
           document.querySelector("#items").innerHTML = basket().map((s, i) => "<li>" + s + " <button type='button' data-i='" + i + "'>Remove</button></li>").join("");
         };
         document.addEventListener("click", (e) => {
           if (e.target.id === "checkout") { sessionStorage.removeItem("basket"); history.pushState({}, "", "/basket/confirm"); render(); }
         });
         render();
       </script>`
    ),
  "/account": () =>
    layout(
      "Sign in",
      `<form onsubmit="event.preventDefault(); document.querySelector('#status').textContent = 'Signed in as ' + this.email.value">
         <label>Email <input name="email" type="email"></label>
         <label>Password <input name="password" type="password"></label>
         <label><input type="checkbox" name="remember"> Remember me</label>
         <button type="submit">Sign in</button>
         <a href="/account/forgotten">Forgotten your password?</a>
       </form>
       <p id="status" role="status"></p>`
    ),
  "/help": () => layout("Help", `<a href="/help/returns">Returns</a>`),
  "/help/returns": () => layout("Returns", `<p>Thirty days.</p>`),
  "/offers": () => layout("Spring offers", `<p>Nothing yet.</p>`),
};

for (const plant of PLANTS) {
  pages[`/plants/${plant.slug}`] = () =>
    layout(
      plant.name,
      `<p>£${plant.price}</p>
       <label>Pot size <select name="size"><option>Small</option><option>Large</option></select></label>
       <button type="button" onclick="add('${plant.slug}')">Add to basket</button>
       <button type="button">Set a watering reminder</button>`
    );
}
pages["/basket/confirm"] = pages["/basket"] as () => string;

export interface ShopServer {
  readonly url: string;
  close(): Promise<void>;
}

/** Starts the shop on 127.0.0.1 and a free port. */
export async function startShop(): Promise<ShopServer> {
  const server: Server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const page = pages[path];
    response.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    response.end(page ? page() : layout("Not found", "<p>No such page.</p>"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}
