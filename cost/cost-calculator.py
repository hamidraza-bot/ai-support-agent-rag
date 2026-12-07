#!/usr/bin/env python3
"""Cost calculator for the AI Customer Support Agent (RAG).

Models the per-message LLM pipeline exactly as shipped in Workflow B
(classifier -> rewrite -> embeddings -> rerank -> agent -> groundedness,
plus regeneration and tool-call rates), then rolls up to monthly platform
costs for n8n / Make / Zapier and an ROI estimate vs human-handled tickets.

Usage:
  python3 cost-calculator.py                          # default scenario table
  python3 cost-calculator.py --conversations 2000 --messages-per-conversation 4
  python3 cost-calculator.py --conversations 500 --json
  python3 cost-calculator.py --strong-in 2.5 --strong-out 10 --human-ticket-cost 9

Prices are USD per 1M tokens. Defaults match gpt-4o-mini / gpt-4o /
text-embedding-3-small list prices at build time (Dec 2026) — override
with flags when provider pricing changes. Platform plan figures are
planning estimates; confirm current pricing before quoting a client.
"""
import argparse, json

# --- Token model per customer message (Workflow B stages) -----------------
# (input_tokens, output_tokens, application_rate)
STAGES = {
    "intent_classifier (cheap)":  (700, 90, 1.00),
    "query_rewrite (cheap)":      (500, 120, 0.60),   # follow-up messages only
    "agent_answer (strong)":      (3400, 320, 1.00),  # system + 5 chunks + history
    "groundedness_check (cheap)": (2200, 60, 0.85),   # skipped for smalltalk
    "regeneration (strong+cheap)": (5600, 380, 0.12), # one retry on groundedness fail
    "history_summary (cheap)":    (1500, 150, 0.08),  # amortized long-conversation cost
}
EMBED_TOKENS_PER_MESSAGE = 100      # query + rewrite variants, batched
RERANK_RATE = 0.70                  # share of messages that rerank
RERANK_COST_PER_SEARCH = 0.002      # Cohere Rerank list price per search

def per_message_cost(p):
    total = 0.0
    breakdown = {}
    for name, (tin, tout, rate) in STAGES.items():
        model = "strong" if "strong" in name else "cheap"
        if name.startswith("regeneration"):
            c = (3400 * p["strong_in"] + 320 * p["strong_out"]
                 + 2200 * p["cheap_in"] + 60 * p["cheap_out"]) / 1e6
        else:
            c = (tin * p[f"{model}_in"] + tout * p[f"{model}_out"]) / 1e6
        breakdown[name] = round(c * rate, 6)
        total += c * rate
    emb = EMBED_TOKENS_PER_MESSAGE * p["embedding"] / 1e6
    breakdown["embeddings"] = round(emb, 6)
    total += emb
    rer = RERANK_COST_PER_SEARCH * RERANK_RATE
    breakdown["rerank"] = round(rer, 6)
    total += rer
    return total, breakdown

def ingestion_cost(documents, chunks_per_doc=8, tokens_per_chunk=650, p=None):
    tokens = documents * chunks_per_doc * tokens_per_chunk
    return tokens * p["embedding"] / 1e6

def platform_costs(messages):
    """Monthly planning estimates (USD) by platform at a message volume."""
    executions = messages + 90            # + A/C/D scheduled runs per month
    make_ops = messages * 12 + 400
    zapier_tasks = messages * 10 + 200
    n8n_cloud = 24 if executions <= 2500 else (60 if executions <= 10000 else 150)
    make = 9 if make_ops <= 10000 else (29 if make_ops <= 40000 else (79 if make_ops <= 150000 else 199))
    zapier = 30 if zapier_tasks <= 2000 else (73 if zapier_tasks <= 10000 else (250 if zapier_tasks <= 50000 else 600))
    return {
        "n8n_self_hosted (VPS + Supabase Pro)": 45,
        "n8n_cloud (+ Supabase Pro)": n8n_cloud + 25,
        "make (+ Supabase Pro)": make + 25,
        "zapier (+ Supabase Pro)": zapier + 25,
        "_units": {"n8n_executions": executions, "make_ops": make_ops, "zapier_tasks": zapier_tasks},
    }

def scenario(conversations, msgs_per_conv, p, human_cost, deflection):
    messages = int(conversations * msgs_per_conv)
    msg_cost, breakdown = per_message_cost(p)
    llm = msg_cost * messages
    ingest = ingestion_cost(500, p=p)
    platforms = platform_costs(messages)
    units = platforms.pop("_units")
    deflected = conversations * deflection
    human_baseline = conversations * human_cost
    result = {
        "conversations_per_month": conversations,
        "messages_per_month": messages,
        "cost_per_message_usd": round(msg_cost, 4),
        "cost_per_conversation_llm_usd": round(msg_cost * msgs_per_conv, 4),
        "llm_monthly_usd": round(llm, 2),
        "ingestion_monthly_usd": round(ingest, 2),
        "stage_breakdown_per_message": breakdown,
        "platform_units": units,
        "platforms": {},
    }
    for name, plat in platforms.items():
        total = llm + ingest + plat
        result["platforms"][name] = {
            "platform_usd": plat,
            "total_monthly_usd": round(total, 2),
            "cost_per_conversation_usd": round(total / conversations, 3),
            "estimated_savings_vs_all_human_usd": round(deflected * human_cost - total, 2),
        }
    result["assumptions"] = {
        "human_ticket_cost_usd": human_cost,
        "deflection_rate": deflection,
        "all_human_baseline_usd": round(human_baseline, 2),
        "note": "Deflection and human-cost figures are planning assumptions, not guarantees; measure with Workflow D after launch.",
    }
    return result

def main():
    ap = argparse.ArgumentParser(description="AI Support Agent cost calculator")
    ap.add_argument("--conversations", type=int, default=None, help="Conversations/month (default: print 4-scenario table)")
    ap.add_argument("--messages-per-conversation", type=float, default=4)
    ap.add_argument("--cheap-in", type=float, default=0.15)
    ap.add_argument("--cheap-out", type=float, default=0.60)
    ap.add_argument("--strong-in", type=float, default=2.50)
    ap.add_argument("--strong-out", type=float, default=10.00)
    ap.add_argument("--embedding", type=float, default=0.02)
    ap.add_argument("--human-ticket-cost", type=float, default=8.0)
    ap.add_argument("--deflection", type=float, default=0.65)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    p = {"cheap_in": args.cheap_in, "cheap_out": args.cheap_out,
         "strong_in": args.strong_in, "strong_out": args.strong_out,
         "embedding": args.embedding}

    volumes = [args.conversations] if args.conversations else [100, 500, 2000, 10000]
    results = [scenario(v, args.messages_per_conversation, p, args.human_ticket_cost, args.deflection) for v in volumes]

    if args.json:
        print(json.dumps(results, indent=2))
        return

    msg_cost, breakdown = per_message_cost(p)
    print("=== Per-message LLM cost (Workflow B pipeline) ===")
    for k, v in breakdown.items():
        print(f"  {k:<34} ${v:.5f}")
    print(f"  {'TOTAL per message':<34} ${msg_cost:.5f}")
    print(f"  Per conversation ({args.messages_per_conversation} msgs): ${msg_cost * args.messages_per_conversation:.4f} LLM cost\n")

    for r in results:
        print(f"=== {r['conversations_per_month']} conversations/month ({r['messages_per_month']} messages) ===")
        print(f"  LLM: ${r['llm_monthly_usd']:.2f}   Ingestion: ${r['ingestion_monthly_usd']:.2f}")
        for name, d in r["platforms"].items():
            print(f"  {name:<38} total ${d['total_monthly_usd']:>8.2f}  (${d['cost_per_conversation_usd']:.3f}/conv, "
                  f"est. savings ${d['estimated_savings_vs_all_human_usd']:.2f})")
        print(f"  All-human baseline at ${args.human_ticket_cost:.0f}/ticket: ${r['assumptions']['all_human_baseline_usd']:.2f}")
        print()

if __name__ == "__main__":
    main()
