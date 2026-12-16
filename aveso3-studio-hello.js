window.AvesO3Studio.registerCard({
  id: "hello",
  title: "Hello World",
  author: "SiliconAves",
  version: "1.0.0",
  subtitle: "Example",
  order: 50,
  open: true,
  mount(body, ctx) {
    const p = document.createElement("p");
    p.textContent = "Hello from my add-on!";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ao3s-btn brand";
    btn.textContent = "Click me";
    btn.addEventListener("click", () => ctx.setStatus("It works.", "ok"));

    body.append(p, btn);
  }
});