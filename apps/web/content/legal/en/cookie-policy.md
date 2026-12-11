---
id: cookies
slug: cookie-policy
title: Cookie Policy
description: "The cookies GenSmart uses (necessary ones and, only with your permission, Google Analytics for analytics and Google Ads and Meta for advertising), what we store in your browser's local storage, and how to change your choice."
lastUpdated: "2026-12-10"
---

# Cookie Policy

**Effective Date:** November 25, 2026

**Last Updated:** December 10, 2026

This Cookie Policy explains how Dysruptia LLC ("we", "us", "our") uses cookies and similar technologies, such as your browser's local storage, on GenSmart (www.gensmart.co).

## What Are Cookies?

Cookies are small text files stored on your device by your web browser. They are widely used to make websites work efficiently and to provide information to the site operators. Local storage is a similar technology: it saves small pieces of data in your browser, but unlike cookies, that data is not sent to the server with each request.

## Cookies We Use

GenSmart uses **necessary cookies**, without which the website and the platform don't work, and, **only if you accept them**, Google **analytics** cookies and Google and Meta **advertising** cookies. The first time you visit GenSmart we ask what you accept; until you answer, and if you reject them, nothing from Google Analytics, Google Ads or Meta is loaded.

### Necessary (always on)

| Cookie          | Purpose                                                                                                                    | Type                                                                | Duration |
|-----------------|----------------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------|----------|
| `refresh_token` | Authentication: maintains your login session                                                                               | HttpOnly, Secure, SameSite=None, shared with gensmart.co subdomains | 7 days   |
| `gs_consent`    | Stores which cookies you accepted or rejected and the version of this policy you saw                                       | First-party, SameSite=Lax, Secure                                   | 180 days |
| `gs_ref`        | Partner program: remembers the code of the last partner link you arrived from, so your sign-up is credited to that partner | First-party, SameSite=Lax, Secure                                   | 400 days |

- **refresh_token:** This cookie is set when you log in to GenSmart. It is used to maintain your authenticated session and to issue new access tokens. This cookie is:
  - **HttpOnly:** Cannot be accessed by JavaScript, protecting against XSS attacks.
  - **Secure:** Only transmitted over HTTPS connections.
  - **Shared only with gensmart.co subdomains:** So that the app and our API, which run on different subdomains, can keep your session. It is not sent to any other site.
  - Automatically rotated on each use for additional security.
- **gs_consent:** Only stores your choice (for example, "analytics yes, advertising no") and the date of this policy. If we change the policy, we ask you again.
- **gs_ref:** Only exists if you arrived through a GenSmart partner's link (their invitation page). It stores the partner's code, not data about you. The latest link replaces the previous one.

### Analytics (only with your consent)

We use **Google Analytics 4**, loaded through **Google Tag Manager**, both from Google LLC, to understand how many people visit each page and which steps they complete (for example, creating an account or choosing a plan). We never send Google Analytics your email, your name, your phone number or anything you type. (Your hashed email and phone number can only go to Google Ads, and only if you accept advertising: see "Advertising".) These cookies are only set after you accept analytics:

| Cookie     | Purpose                                                      | Duration |
|------------|--------------------------------------------------------------|----------|
| `_ga`      | Distinguishes one visitor from another (a random identifier) | 2 years  |
| `_ga_<id>` | Keeps that visitor's session state                           | 2 years  |

If you accepted analytics, when you create your account or start a payment we store the `_ga` cookie identifier in your organization's account (only that random number, nothing else from the cookie). Our servers use it to report plan payments to Google Analytics, including renewals: amount, currency, plan and invoice ID. Never your email, your name or your card details.

Source: [Google Analytics cookie usage on websites](https://support.google.com/analytics/answer/11397207) and [How Google uses cookies](https://policies.google.com/technologies/cookies). Google processes this data under its [privacy policy](https://policies.google.com/privacy).

### Advertising (only with your consent)

If you accept advertising cookies, we use:

- **Google Ads** (Google LLC): to measure whether our ads lead to accounts being created or plans being purchased (conversions) and to show GenSmart ads to people who visited our website (remarketing and audiences).
- **Google Ads enhanced conversions:** if you accept advertising and create an account, Google Ads may receive your email address and, if you provided it, your phone number, **hashed (SHA-256)**, to match the conversion to the ad. Google does not receive your email or phone number in readable text.
- **Meta Pixel** (Meta Platforms, Inc.): to measure our ads on Facebook and Instagram and, later on, to show GenSmart ads to people who visited our website.

These cookies are only set after you accept advertising:

| Cookie    | Provider | Purpose                                                    | Duration |
|-----------|----------|------------------------------------------------------------|----------|
| `_gcl_au` | Google   | Links visits and conversions to our ads                    | 90 days  |
| `_gcl_aw` | Google   | Stores the ID of a click on a Google ad                    | 90 days  |
| `_gcl_dc` | Google   | Stores the ID of a click on Google campaigns               | 90 days  |
| `_fbp`    | Meta     | Tells one browser from another to measure our ads          | 90 days  |
| `_fbc`    | Meta     | Stores the ID of a click on a Meta ad                      | 90 days  |

Google and Meta may also use their own cookies on their domains (for example, doubleclick.net or facebook.com), under their policies: [Google's privacy policy](https://policies.google.com/privacy) and [Meta's privacy policy](https://www.facebook.com/privacy/policy/).

Source: [Cookies Google uses for advertising](https://business.safety.google/adscookies/), [About Google Ads enhanced conversions](https://support.google.com/google-ads/answer/9888656) and [Meta's `fbp` and `fbc` parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc/).

## Changing Your Choice

You can change or withdraw your consent at any time from **"Cookie preferences"**, in the website footer or in your account menu inside the platform. If you withdraw consent to analytics, we stop using Google Analytics, delete its `_ga` cookies from this site, delete the stored identifier from your account and stop sending your payments. If you withdraw it while signed out, the identifier in your account is deleted the next time you sign in to the platform. If you withdraw consent to advertising, we stop loading Google Ads and the Meta Pixel and delete the `_gcl_au`, `_gcl_aw`, `_gcl_dc`, `_fbp` and `_fbc` cookies from this site. Anything Google or Meta already received remains under their policies.

## Local Storage on Our Website

Our public website saves these preferences in your browser's local storage. They stay on your device, and we do not use them to track you:

| Key                                               | Purpose                                                                                                                       |
|---------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------|
| `gs_language`                                     | Remembers the language you chose                                                                                              |
| `gs_lang_hint_dismissed`                          | Remembers that you closed the suggestion to switch languages                                                                  |
| `gs-docs-theme`                                   | Remembers the light or dark theme you chose in the help guides                                                                |
| `gs-academy-progress` and `gs-academy-{courseId}` | Save your progress in GenSmart Academy courses                                                                                |
| `gs_purchase_tracked`                             | In the platform, prevents counting the same payment twice in analytics (stores the Stripe checkout session ID, not your data) |

## Web Widget

The GenSmart web widget (embedded on your customers' websites) uses **localStorage** (not cookies) to maintain chat sessions:

- `gs_widget_session_{agentId}`: stores the conversation session ID
- `gs_widget_msgs_{agentId}`: caches recent messages for faster loading

These are stored in the end-user's browser and are not transmitted to any third party.

By default, before the first message, the widget shows a notice stating that the person is chatting with an artificial intelligence, that the conversation is stored, and that it is processed by third-party providers, with a link to our Privacy Policy and, if the customer has set one, to theirs. This notice does not depend on cookie preferences. The customer can turn it off in the widget settings; in that case, it is the customer who must tell you all of this by other means before your first message.

## Third-Party Content

Some features load content from third parties, which may use their own cookies or similar technologies under their own policies:

- **Cloudflare Turnstile:** Protects our forms against spam. It processes technical data from your browser to tell people from bots. See [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/).
- **YouTube videos:** Some help guides include videos. The player loads in YouTube's privacy-enhanced mode and only after you click play; until then, nothing is loaded from YouTube. See [Google's privacy policy](https://policies.google.com/privacy).

## What We Do NOT Use

- No analytics or advertising cookies without your consent
- No third-party cookies, except Google Analytics, Google Ads and Meta when you accept them and those that third-party content may set once you choose to load it (see above)
- We do not sell your data

## Managing Cookies and Local Storage

You can manage or delete cookies and local storage through your browser settings:

- **Chrome:** Settings > Privacy and Security > Cookies
- **Firefox:** Settings > Privacy & Security > Cookies
- **Safari:** Preferences > Privacy > Cookies
- **Edge:** Settings > Privacy > Cookies

Note: Deleting the `refresh_token` cookie will log you out of GenSmart. Deleting `gs_consent` means we will ask again which cookies you accept. Deleting local storage resets your preferences and your course progress.

## Changes to This Policy

We may update this Cookie Policy if we introduce new cookies or change how we use existing ones. Changes will be noted on this page with an updated "Last Updated" date.

## Language

This Cookie Policy is written in English. We may provide translations for your convenience. If there is any conflict or inconsistency between the English version and a translation, the English version prevails.

## Contact Us

If you have questions about our use of cookies:

- **Email:** privacy@gensmart.co
- **Company:** Dysruptia LLC
- **Website:** [www.gensmart.co](https://www.gensmart.co)
