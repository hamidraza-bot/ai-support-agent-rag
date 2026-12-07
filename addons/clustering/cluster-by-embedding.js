/**
 * Embedding-based knowledge-gap clustering (premium add-on).
 *
 * Upgrades Workflow C's lexical clustering: gaps are grouped by cosine
 * similarity of their question embeddings, so paraphrases land in the
 * same cluster ("where is my refund?" + "money back status?").
 *
 * Input: rows from gap_cluster_candidates() (migration 010):
 *   { gap_id, question, occurrence_count, reason, question_embedding }
 * question_embedding may be an array of numbers or a pgvector string
 * "[0.1,0.2,...]".
 *
 * Output clusters match Workflow C's shape: representative = the
 * highest-occurrence gap, member ids, total occurrences. Drop this into
 * Workflow C in place of the lexical "Cluster Gaps" code node, or run
 * it in any JS runtime.
 */
'use strict';

function parseEmbedding(value) {
  if (Array.isArray(value)) return value.map(Number);
  if (typeof value === 'string') {
    return value.replace(/^\[|\]$/g, '').split(',').map(Number);
  }
  return [];
}

function cosine(a, b) {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/**
 * Cluster gaps by embedding similarity.
 * Strategy: sort by occurrence (desc), then greedily attach each gap to
 * the first cluster whose representative is similar enough; otherwise
 * start a new cluster. Member-max comparison keeps paraphrase chains
 * together without drifting too far from the representative.
 */
function clusterByEmbedding(gaps, { threshold = 0.80, maxClusters = 10, memberMax = true } = {}) {
  const items = (gaps || [])
    .map(g => ({ ...g, embedding: parseEmbedding(g.question_embedding) }))
    .filter(g => g.embedding.length > 0)
    .sort((a, b) => (b.occurrence_count || 0) - (a.occurrence_count || 0));

  const clusters = [];
  for (const item of items) {
    let placed = false;
    for (const cluster of clusters) {
      const sims = memberMax
        ? cluster.members.map(m => cosine(item.embedding, m.embedding))
        : [cosine(item.embedding, cluster.representative.embedding)];
      if (Math.max(...sims) >= threshold) {
        cluster.members.push(item);
        cluster.total_occurrences += item.occurrence_count || 0;
        placed = true;
        break;
      }
    }
    if (!placed) {
      clusters.push({
        representative: item,
        members: [item],
        total_occurrences: item.occurrence_count || 0
      });
    }
  }

  return clusters
    .sort((a, b) => b.total_occurrences - a.total_occurrences)
    .slice(0, maxClusters)
    .map(c => ({
      representative_gap_id: c.representative.gap_id,
      representative_question: c.representative.question,
      gap_ids: c.members.map(m => m.gap_id),
      questions: c.members.map(m => m.question),
      total_occurrences: c.total_occurrences,
      member_count: c.members.length
    }));
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { parseEmbedding, cosine, clusterByEmbedding };
}
