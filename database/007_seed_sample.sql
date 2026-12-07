-- ============================================================================
-- Migration 007 (optional): demo tenant + sample documents for a first run.
-- Chunks are intentionally NOT seeded with fake embeddings: run Workflow A
-- against knowledge-base-sample/ to generate real chunks, then test with:
--
--   select * from public.hybrid_search(
--     '11111111-1111-1111-1111-111111111111',
--     'how long do returns take',
--     '<embedding from your embedding call>'::vector(1536),
--     20, 'en', null, 0.30
--   );
-- ============================================================================

insert into public.clients (id, slug, name, config)
values (
  '11111111-1111-1111-1111-111111111111',
  'demo-store',
  'Demo Store',
  '{"tone": "friendly", "languages": ["en"], "timezone": "Europe/London"}'::jsonb
)
on conflict (id) do nothing;

insert into public.documents (
  client_id, source, external_id, title, url, content_hash, language, tags, last_synced_at
)
values
  (
    '11111111-1111-1111-1111-111111111111',
    'upload',
    'sample-returns-policy',
    'Returns and Refunds Policy',
    'https://demo-store.example.com/policies/returns',
    md5('sample-returns-policy-v1'),
    'en',
    array['returns', 'refunds', 'policy'],
    now()
  ),
  (
    '11111111-1111-1111-1111-111111111111',
    'upload',
    'sample-shipping-faq',
    'Shipping and Delivery FAQ',
    'https://demo-store.example.com/pages/shipping',
    md5('sample-shipping-faq-v1'),
    'en',
    array['shipping', 'delivery', 'faq'],
    now()
  )
on conflict (client_id, source, external_id) where external_id is not null
do nothing;
