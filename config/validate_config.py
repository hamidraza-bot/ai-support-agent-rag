#!/usr/bin/env python3
"""Validate a client config against the product's rules and the shipped
workflows. Stdlib only.

Usage:
  python3 validate_config.py [path/to/client-config.json]

Checks:
  1. JSON parses; required keys present; enums and numeric ranges sane.
  2. Cross-field rules (chunk_max >= chunk_target, business-hours format...).
  3. Coverage: every config key and env var referenced by the workflow JSONs
     exists in client-config.json / .env.example (catches config drift).
  4. Presets only use known keys.
Exit code 0 = valid, 1 = problems found (each printed).
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
problems = []


def check(cond, msg):
    if not cond:
        problems.append(msg)


def load_json(path):
    try:
        return json.loads(Path(path).read_text())
    except Exception as e:  # noqa: BLE001
        problems.append(f"{path}: invalid JSON ({e})")
        return {}


def main():
    cfg_path = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "client-config.json"
    cfg = load_json(cfg_path)

    # 1-2. Structure and cross-field rules
    check(isinstance(cfg.get("company_name"), str) and cfg["company_name"], "company_name is required")
    check(cfg.get("tone", "friendly") in ("friendly", "professional", "concise"), "tone must be friendly|professional|concise")
    check(cfg.get("whatsapp_provider", "twilio") in ("twilio", "meta"), "whatsapp_provider must be twilio|meta")
    hd = cfg.get("helpdesk", {})
    check(hd.get("provider", "zendesk") in ("zendesk", "freshdesk", "zoho", "hubspot", "sheets", "email"),
          "helpdesk.provider not supported")
    com = cfg.get("commerce", {})
    check(com.get("provider", "shopify") in ("shopify", "woocommerce", "none"), "commerce.provider not supported")
    check(cfg.get("chunk_max_tokens", 800) >= cfg.get("chunk_target_tokens", 650),
          "chunk_max_tokens must be >= chunk_target_tokens")
    ret = cfg.get("retrieval", {})
    for k in ("min_similarity", "min_relevance"):
        check(0 <= ret.get(k, 0.3) <= 1, f"retrieval.{k} must be 0-1")
    check(ret.get("rerank_top", 5) <= ret.get("top_k", 20), "retrieval.rerank_top must be <= top_k")
    esc = cfg.get("escalation", {})
    check(0 <= esc.get("low_intent_confidence", 0.55) <= 1, "escalation.low_intent_confidence must be 0-1")
    check(esc.get("refund_limit", 100) >= 0, "escalation.refund_limit must be >= 0")
    models = cfg.get("models", {})
    check(models.get("embedding", "text-embedding-3-small") == "text-embedding-3-small",
          "models.embedding must produce 1536-dim vectors for the shipped schema (text-embedding-3-small)")
    time_re = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
    for day, hours in (cfg.get("business_hours") or {}).items():
        check(day in ("mon", "tue", "wed", "thu", "fri", "sat", "sun"), f"business_hours: unknown day {day}")
        check(time_re.match(str(hours.get("open", ""))), f"business_hours.{day}.open must be HH:MM")
        check(time_re.match(str(hours.get("close", ""))), f"business_hours.{day}.close must be HH:MM")
    w = cfg.get("widget", {})
    if w.get("primary_color"):
        check(re.match(r"^#[0-9a-fA-F]{6}$", w["primary_color"]), "widget.primary_color must be #rrggbb")

    # 3. Coverage against shipped workflows
    wf_dir = ROOT / "workflows"
    env_text = (HERE / ".env.example").read_text() if (HERE / ".env.example").exists() else ""
    env_vars, cfg_keys, nested = set(), set(), set()
    for f in sorted(wf_dir.glob("n8n-workflow-*.json")):
        text = f.read_text()
        env_vars |= set(re.findall(r"\$env\.([A-Z][A-Z0-9_]*)", text))
        cfg_keys |= set(re.findall(r"\bcfg\.([a-z][a-z0-9_]*)", text))
        cfg_keys |= set(re.findall(r"\bconfig\.([a-z][a-z0-9_]*)", text))
        nested |= set(re.findall(r"\bcfg\.([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)", text))
        nested |= set(re.findall(r"\bconfig\.([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)", text))
    for v in sorted(env_vars):
        check(re.search(rf"^{v}=", env_text, re.M), f".env.example missing {v} (referenced by workflows)")
    ignore = {"join"}  # Array.prototype.join false positive
    # Workflow A's website nodes read sitemap_url/max_pages/exclude_patterns off
    # the per-source job item (spread from sources.website), not the top level.
    job_fields = {"sitemap_url", "max_pages", "exclude_patterns"}
    website = (cfg.get("sources") or {}).get("website") or {}
    for k in sorted(job_fields):
        check(k in website, f"client-config.json missing sources.website.{k} referenced by workflows")
    for k in sorted(cfg_keys - ignore - job_fields):
        check(k in cfg, f"client-config.json missing key '{k}' referenced by workflows")
    for parent, child in sorted(nested):
        if child in ignore:
            continue
        node = cfg.get(parent)
        check(isinstance(node, dict) and child in node,
              f"client-config.json missing nested key '{parent}.{child}' referenced by workflows")

    # 4. Presets use known keys only
    for preset_path in sorted((HERE / "presets").glob("*.json")):
        preset = load_json(preset_path)
        for k in preset:
            if k.startswith("_"):
                continue
            check(k in cfg, f"preset {preset_path.name}: unknown key '{k}'")

    if problems:
        print(f"INVALID ({len(problems)} problems):")
        for p in problems:
            print(" -", p)
        return 1
    print("VALID: structure, cross-field rules, workflow coverage and presets all check out.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
