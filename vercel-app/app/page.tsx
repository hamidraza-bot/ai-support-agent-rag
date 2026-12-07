import ChatDemo from "./components/ChatDemo";

const FEATURES = [
  {
    title: "Cited answers, never guesses",
    body: "Every reply is grounded in your knowledge base and verified by a groundedness checker before sending. Fail twice — a human takes over.",
  },
  {
    title: "Verified order lookup",
    body: "Live Shopify & WooCommerce order status, revealed only after order-number + checkout-email verification in code. No data leaks.",
  },
  {
    title: "Smart human handoff",
    body: "9 escalation triggers route angry, legal, VIP and refund cases to Zendesk/Freshdesk with a summary and suggested reply.",
  },
  {
    title: "Self-learning knowledge loop",
    body: "Unanswered questions cluster into draft FAQs. Your team approves in one click and the agent knows it instantly.",
  },
  {
    title: "104-case evaluation gate",
    body: "Go-live requires ≥90% golden accuracy, zero hallucinated policies, 100% prompt-injection block rate. You see the report first.",
  },
  {
    title: "Analytics that prove ROI",
    body: "Daily deflection, CSAT, latency and cost-per-conversation reports — measured from real traffic, never promised upfront.",
  },
];

const TIERS = [
  { name: "Starter", setup: "$490", monthly: "$149/mo", points: ["500 conversations/mo", "Website widget", "1 knowledge source", "Email support"] },
  { name: "Pro", setup: "$990", monthly: "$299/mo", points: ["2,000 conversations/mo", "Widget + WhatsApp + Email", "Dashboard + streaming + cache", "Priority support"], hot: true },
  { name: "Enterprise", setup: "$1,990", monthly: "$599/mo", points: ["10,000 conversations/mo", "All channels + voice", "Full premium bundle", "Monthly review call"] },
];

export default function Home() {
  return (
    <main>
      <header className="nav">
        <div className="logo">AI Support Agent</div>
        <nav>
          <a href="#demo">Live Demo</a>
          <a href="#features">Features</a>
          <a href="#pricing">Pricing</a>
          <a href="https://github.com/hamidraza-bot/ai-support-agent-rag" target="_blank" rel="noreferrer">
            GitHub
          </a>
          <a className="btn small" href="https://www.fiverr.com/hamidraza462" target="_blank" rel="noreferrer">
            Hire Me
          </a>
        </nav>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <span className="badge">RAG-POWERED · 24/7 · CITED ANSWERS</span>
          <h1>
            AI Customer Support Agent that <em>cannot hallucinate</em> your policies
          </h1>
          <p>
            Answers only from your knowledge — with citations. Looks up live orders securely.
            Escalates to humans with full context. Learns from every unanswered question.
            Running cost ≈ $0.06 per conversation.
          </p>
          <div className="cta-row">
            <a className="btn" href="#demo">Try the live demo</a>
            <a className="btn ghost" href="https://github.com/hamidraza-bot/ai-support-agent-rag" target="_blank" rel="noreferrer">
              View open-source system
            </a>
          </div>
          <div className="stats">
            <div><b>344</b><span>n8n nodes</span></div>
            <div><b>104</b><span>evaluation cases</span></div>
            <div><b>0</b><span>hallucinated policies tolerated</span></div>
            <div><b>~$0.06</b><span>per conversation</span></div>
          </div>
        </div>
        <div id="demo" className="hero-demo">
          <ChatDemo />
          <p className="demo-note">
            Live demo on sample store knowledge. Production deployments connect your real docs,
            Shopify/WooCommerce orders and helpdesk.
          </p>
        </div>
      </section>

      <section id="features" className="section">
        <h2>Why businesses trust it</h2>
        <div className="grid">
          {FEATURES.map((f) => (
            <article key={f.title} className="card">
              <h3>{f.title}</h3>
              <p>{f.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section how">
        <h2>Live in under a week</h2>
        <ol>
          <li><b>Day 1–2:</b> Knowledge ingestion + configuration</li>
          <li><b>Day 3–4:</b> Channel setup + evaluation tuning</li>
          <li><b>Day 5:</b> Evaluation gate + go-live + team walkthrough</li>
        </ol>
        <p>Works with Shopify, WooCommerce, Zendesk, Freshdesk, Zoho, HubSpot, WhatsApp, email and your website chat.</p>
      </section>

      <section id="pricing" className="section">
        <h2>Pricing</h2>
        <div className="grid tiers">
          {TIERS.map((t) => (
            <article key={t.name} className={`card tier ${t.hot ? "hot" : ""}`}>
              {t.hot && <span className="badge">MOST POPULAR</span>}
              <h3>{t.name}</h3>
              <div className="price">{t.setup} <small>setup</small></div>
              <div className="monthly">{t.monthly}</div>
              <ul>
                {t.points.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              <a className="btn" href="https://www.fiverr.com/hamidraza462" target="_blank" rel="noreferrer">
                Start with {t.name}
              </a>
            </article>
          ))}
        </div>
        <p className="demo-note">Deflection is measured after launch with daily reports — never guaranteed, always reported.</p>
      </section>

      <footer>
        <p>
          Built by <b>Hamid Raza</b> — AI Automation Engineer ·{" "}
          <a href="https://github.com/hamidraza-bot/ai-support-agent-rag" target="_blank" rel="noreferrer">GitHub</a> ·{" "}
          <a href="https://www.fiverr.com/hamidraza462" target="_blank" rel="noreferrer">Fiverr</a> ·{" "}
          <a href="https://www.linkedin.com/in/hamid-raza-b4338938a" target="_blank" rel="noreferrer">LinkedIn</a>
        </p>
      </footer>
    </main>
  );
}
