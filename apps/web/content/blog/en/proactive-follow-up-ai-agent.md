---
id: "seguimiento-proactivo-agente-de-ia"
title: "Proactive follow-up: your agent picks up the conversations that go cold"
description: "The agent spots who stopped replying, decides whether it is worth writing and returns with a useful message. How it works, which rules it follows and how to turn it on."
seoTitle: "Proactive Follow-Up With an AI Agent | GenSmart"
seoDescription: "Proactive follow-up makes your AI agent pick up quiet conversations on its own and remind customers of appointments. How it works and how to turn it on."
date: "2026-12-28"
updated: "2026-12-29"
category: "crm"
sub: "crm"
read: 10
cover: "/site/img/blog/en/proactive-follow-up-ai-agent.webp"
language: "en"
---

Proactive follow-up makes an AI agent pick up unanswered conversations on its own, with a useful message and without pushing. It can also remind the customer of an appointment, ask them to confirm it and offer another time if it is cancelled. It stops by itself when the customer replies, books, buys or asks not to be messaged.

## Why do sales get lost in a conversation?

Most sales and appointments are not lost because the customer says no. They are lost because the conversation goes cold. The customer asks the price, gets distracted, the day goes by and nobody writes again.

The business almost never has time to review every conversation and write to everyone who stopped replying. When someone does it by hand, it is usually late or with a generic message, the kind that asks if you are still interested and helps nobody. Every abandoned conversation is an appointment that was not booked or an order that was not placed.

## What does proactive follow-up do, step by step?

1. It detects conversations that went quiet, meaning those where the last message was the agent's.
2. It decides whether it is worth writing and what to say, based on the conversation, the customer profile in the CRM and the business goal.
3. It writes a concrete message. If a calendar is connected, it offers real free slots. If a store is connected, it can mention the product and stock.
4. It does not repeat itself between attempts and does not ask again what the customer already answered.
5. It stops by itself when the customer replies, books, buys or asks not to receive more messages.
6. It measures how many conversations, appointments and orders it recovered.

## A real example

In a GenSmart test with an agency's sales agent, a customer wrote “I have a clothing store” and then answered the agent's question: “No customers are coming.” Then they stopped replying.

![GenSmart inbox with a WhatsApp conversation handled by the agent](/site/img/app/bandeja-gensmart-en.webp)

A few hours later, the agent checked the real calendar and wrote: “An automatic WhatsApp reply helps you not lose anyone who writes after hours, and Google and Meta campaigns bring new customers. Would a call tomorrow at 10:15 a.m. or 2:00 p.m. work to review your case?”

The customer replied that 2 p.m. worked and the agent booked the call. GenSmart logged one conversation picked up and one appointment, attributed to follow-up. The day before, the customer received the reminder with the buttons “Confirm” and “I need to change it.” They tapped “Confirm” and the appointment was marked as confirmed by the customer in the calendar.

:::nota Heads up
This is an example from a test, not a promise of results. What follow-up recovers depends on each business, its agent and its customers.
:::

## Which goal to choose for your business

Follow-up is set up with a goal, which defines the tone, the type of message and the recommended timing. GenSmart can suggest the goal by reading the agent's instructions.

| Goal | Who it is for | What it does | Recommended timing |
| --- | --- | --- | --- |
| Booking | Clinics, practices, aesthetics, services with appointments | Picks up with whoever asked and did not book, using real free slots | 1 h, 20 h, 3 days |
| Sales or online store | Shops and catalogs | Resolves the doubt and reminds of the product, with real stock and price if connected | 45 min, 20 h, 2 days |
| Cash on delivery | Sellers using Dropi or similar platforms | Quick follow-up, with product and shipping data | 25 min, 4 h, 1 day |
| Leads and B2B | Agencies and professional services | Picks up calmly and proposes a call or the next step | 4 h, 22 h, 5 days |
| Other | Any other case | Picks up in a general way toward the agent's goal | 2 h, 20 h, 3 days |

The times are recommendations and can be customized. Each attempt can be turned on or off.

## The rules that keep it from being spam

### At most three attempts per cycle

When the customer stops replying, a cycle of up to three attempts begins. If they reply, the cycle is cancelled and a new one starts only if the conversation goes quiet again. As a safeguard, there are at most 6 sends per conversation in 30 days.

### Meta's 24-hour rule

Within 24 hours of the customer's last message you can write free text. That is where attempts 1 and 2 go out. After 24 hours, WhatsApp only allows templates approved by Meta. That is where attempt 3 goes out, if a template is chosen. On Instagram and Messenger, attempt 3 does not apply: only 1 and 2 are sent. GenSmart does not let you set timing that breaks these rules.

### Quiet hours

By default it does not write between 8:00 p.m. and 8:00 a.m. The message waits until quiet hours end, and you can change them.

### When it does not write

- The customer already booked an appointment that has not happened yet, or already placed an order.
- The customer asked not to receive more messages. They are marked and the mark can be removed from the inbox if they change their mind.
- A team member took the conversation, the agent is paused, or the conversation is closed or snoozed.
- The owner is replying from the WhatsApp Business app with coexistence.
- The attempt limits were reached.

If the customer asks to be messaged later, the agent respects it. On WhatsApp, with a template chosen and seven days or less away, it writes at that time. If it cannot, it alerts the owner to write personally. It never writes earlier than requested.

## Relevant messages, not machine messages

Before writing, the agent reviews the conversation with its dates, the customer profile in the CRM without sensitive data, the knowledge base, the agent's instructions and previous follow-ups so it does not repeat itself. If the message is too similar to an earlier one, it rewrites it, and if it still repeats, it does not send it. The agent can also decide not to write if the customer already closed the topic.

If tools are connected, it checks them before writing: the calendar, a Dropi account or a store such as WooCommerce or Tiendanube. It only reads. It never books, creates orders or sends anything on its own. Booking or buying happens when the customer replies and the agent follows its normal flow.

## Appointment reminders and rescheduling

Reminders work even if conversation follow-up is turned off. The customer receives a reminder 24 hours and 2 hours before, as you choose. On WhatsApp it carries the buttons “Confirm” and “I need to change it”; on the other channels it goes out as text, and it is not sent on web chat.

- If they tap “Confirm”, the appointment is marked as confirmed by the customer in the calendar.
- If they tap “I need to change it”, the agent offers two real time slots and moves the same appointment, without duplicating it.
- If the customer has not written in the last 24 hours, WhatsApp requires an approved utility template. GenSmart provides a suggested one with the two buttons.

If the business cancels an appointment from the calendar and the option to offer rescheduling is on, GenSmart asks for confirmation and writes to the customer with an apology and two free slots. During quiet hours, the message goes out when they end. If the customer cannot be reached, for example because the 24-hour window passed, it alerts the owner.

## How to turn it on in five minutes

1. Open My agents, choose the agent and go to the Proactive follow-up tab.
2. Turn on “Pick up unanswered conversations”.
3. Choose the goal or use “Suggest from the prompt”.
4. Keep the recommended timing or customize it.
5. Adjust the quiet hours.
6. Leave real data from your tools turned on if the agent has a calendar or store connected.
7. For attempt 3 on WhatsApp, choose an approved template or create the suggested one.
8. Save. Before letting it run, use “Simulate follow-up” with two or three recent conversations.

The simulator shows what follow-up would do at that moment, with the message, the data it checked and the reason, without sending or saving anything. It also explains when it would send nothing.

:::nota Requirements
Available on the Pro and Enterprise plans. The agent must be published and have at least one channel connected. For attempt 3 and for reminders outside 24 hours on WhatsApp you need an approved template and a payment method in Meta.
:::

## How to measure what it brings

The tab shows results for the last 30 or 90 days: conversations picked up, those that moved forward in the funnel, appointments and orders created. It counts what happened in the seven days after a follow-up. It also shows what works by attempt, hour and channel, and when there is enough data it suggests timing changes based on your own customers. In the inbox, messages carry the mark “Automatic follow-up” and you can cancel follow-up for a specific conversation.

:::nota Heads up
Results counts Dropi orders and paid Tiendanube orders. For other online stores an estimated value that you define is used, always shown separately from real orders.
:::

## Eight good practices

1. Start with the recommended timing. It is designed for each goal and respects Meta's rules.
2. Connect the calendar or the store. A message with real slots or stock converts better than one that only asks if you are still interested.
3. Keep the agent's instructions up to date: follow-up uses those instructions and the knowledge base.
4. Create the templates from the start, the one for picking up the conversation and the one for appointment reminders.
5. Use the simulator with real conversations before letting it run.
6. Review the results every week.
7. Respect your business's quiet hours.
8. Turn on reminders if you book appointments: they help reduce no-shows.

To see how this feature looks inside GenSmart, visit the [proactive follow-up page](/en/product/proactive-follow-up). The step by step setup is in the [proactive follow-up guide](/en/docs/proactive-follow-up). If you use the WhatsApp Business app, also see [coexistence](/en/blog/whatsapp-business-coexistence-with-an-ai-agent). Proactive follow-up is on the [Pro and Enterprise plans](/en/pricing). Pro has a 15-day free trial. Read next: [following up with customers who go quiet](/en/blog/following-up-with-customers-who-go-quiet).

## Frequently asked questions

### Will the agent flood my customers with messages?

No. It is at most three attempts per cycle and six per conversation in 30 days. It respects quiet hours, stops if the customer replies, books, buys or asks not to be messaged, and does not repeat messages.

### Can follow-up book or create orders on its own?

No. It only reads data. Booking or buying happens when the customer replies and the agent follows its normal flow.

### Which plans include it and what does it cost?

It is included in Pro and Enterprise. Messages sent count toward the plan's messages. WhatsApp templates are charged by Meta directly to your account, depending on category and country.

### Does it work on Instagram and Messenger?

Yes, with attempts 1 and 2, within 24 hours. Attempt 3 with a template is WhatsApp only.

### What if the customer says they do not want more messages?

They are marked as not wanting follow-ups and are not written to again. If they change their mind, the mark can be removed from the inbox.

### What if I am already writing to the customer?

If you take over the conversation in the inbox or reply from the WhatsApp Business app with coexistence, follow-up does not write.

### How do I know it is working?

In the agent's results tab and on the Today page card: conversations picked up, appointments and orders.
