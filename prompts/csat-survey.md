# CSAT Survey Messages

Used by the chat widget (Deliverable 9) at conversation end and by channel follow-ups. Ratings post to Workflow B's `POST /chat/feedback` webhook (`rating_type: "csat"`, `csat_value: 1-5`). Keep the ask to one question; never gate resolution on a rating.

## Ask (shown after a resolved answer or at chat end)

| Language | Message |
|---|---|
| en | How did we do? Tap a star to rate this conversation. |
| ur | Humari service kaisi lagi? Is guftagu ko rating dene ke liye star par tap karein. |
| ar | كيف كانت خدمتنا؟ اضغط على نجمة لتقييم هذه المحادثة. |
| es | ¿Cómo lo hicimos? Toca una estrella para calificar esta conversación. |
| fr | Comment avons-nous fait ? Touchez une étoile pour évaluer cette conversation. |
| de | Wie haben wir uns geschlagen? Tippen Sie auf einen Stern, um dieses Gespräch zu bewerten. |

## Thank-you (4–5 stars)

| Language | Message |
|---|---|
| en | Thank you! Glad we could help. |
| ur | Shukriya! Khushi hui ke hum madad kar sakay. |
| ar | شكراً لك! سعداء بمساعدتك. |
| es | ¡Gracias! Nos alegra haberte ayudado. |
| fr | Merci ! Ravi d'avoir pu vous aider. |
| de | Vielen Dank! Schön, dass wir helfen konnten. |

## Low-score follow-up (1–3 stars, optional free text)

| Language | Message |
|---|---|
| en | Sorry we missed the mark. What could we have done better? (optional) |
| ur | Mazrat, hum umeed par poora nahi utray. Hum kya behtar kar sakte thay? (ikhtiyari) |
| ar | نأسف لأننا لم نكن عند حسن ظنك. ما الذي كان يمكننا فعله بشكل أفضل؟ (اختياري) |
| es | Perdón por no estar a la altura. ¿Qué podríamos haber hecho mejor? (opcional) |
| fr | Désolé de ne pas avoir été à la hauteur. Qu'aurions-nous pu mieux faire ? (optionnel) |
| de | Es tut uns leid, dass wir Ihre Erwartungen nicht erfüllt haben. Was hätten wir besser machen können? (optional) |

## Notes

- A CSAT submission closes the conversation (`status = closed`, `csat_score` stored). Low scores with comments are gold for the evaluation suite — they become golden-set candidates.
- Thumbs up/down on individual answers uses the same feedback webhook (`rating_type: "thumbs"`); thumbs-down also logs a knowledge gap.
- On WhatsApp/email, send the ask as a single follow-up message with a 1–5 reply prompt instead of stars.
