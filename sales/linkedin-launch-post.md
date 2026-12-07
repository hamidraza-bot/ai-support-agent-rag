# LinkedIn Launch Post — AI Customer Support Agent (RAG)

*Draft for Hamid's approval before publishing (standing rule: nothing posts without his go-ahead).*

---

Most AI chatbots have the same fatal flaw: they guess.

A customer asks about your return policy, the bot invents one — and your brand pays for it.

So I built a support agent that is architecturally incapable of guessing:

✅ Answers ONLY from the client's knowledge — every claim carries a citation
✅ Looks up live orders only after order-number + email verification in code
✅ A groundedness checker verifies every reply before sending — fail twice, a human takes over
✅ 9 escalation triggers (angry, legal, VIP, refund decisions…) route to Zendesk/Freshdesk with a summary + suggested reply
✅ Unanswered questions become draft FAQs the team approves in one click
✅ Go-live is gated by a 104-case evaluation: ≥90% accuracy, ZERO hallucinated policies, 100% injection block rate

The full production system is open on GitHub — Supabase/pgvector database, 4 n8n workflows (344 nodes), embeddable widget, Make/Zapier versions, GDPR pack, cost model, and 7 premium add-ons:

👉 https://github.com/hamidraza-bot/ai-support-agent-rag

Running cost: ~$0.06 per conversation. Deflection is measured daily after launch — never guaranteed, always reported.

Building for e-commerce or SaaS and drowning in "where is my order" tickets? My DMs are open — I'll demo it on your own FAQ.

#n8n #AIAutomation #RAG #AIagents #CustomerSupport #Shopify #SaaS

---

*Numbers check (verified at build): 344 nodes = 109+133+58+44; 104 cases = 50 golden + 54 adversarial; $0.06/conversation from the cost model. Attach: repo link preview or the widget demo screenshot.*

---

## Published version (2026-12-08)

**Post:** https://www.linkedin.com/feed/update/urn:li:activity:7535817956144914432/ (public; 3 images attached; GitHub link displays as https://lnkd.in/dEduicgc)

Final caption as published (SEO version with 15 hashtags) is the text beginning "I built an AI Customer Support Agent that cannot hallucinate your policies." — full text in the post. Verified on the post page: all 3 images visible in order, caption exact, repo link clickable.
