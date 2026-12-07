---
id: cookies
slug: cookie-policy
title: Cookie Policy
description: "The cookies GenSmart uses (necessary ones and, only with your permission, Google Analytics), what we store in your browser's local storage, and how to change your choice."
lastUpdated: "2026-12-05"
---

# Cookie Policy

**Effective Date:** November 25, 2026

**Last Updated:** December 5, 2026

This Cookie Policy explains how Dysruptia LLC ("we", "us", "our") uses cookies and similar technologies, such as your browser's local storage, on GenSmart (www.gensmart.co).

## What Are Cookies?

Cookies are small text files stored on your device by your web browser. They are widely used to make websites work efficiently and to provide information to the site operators. Local storage is a similar technology: it saves small pieces of data in your browser, but unlike cookies, that data is not sent to the server with each request.

## Cookies We Use

GenSmart uses **necessary cookies**, without which the website and the platform don't work, and, **only if you accept them**, Google **analytics** cookies. The first time you visit GenSmart we ask what you accept; until you answer, and if you reject them, nothing from Google Analytics is loaded.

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
- **gs_ref:** Only exists if you arrived through a GenSmart partner's link (`?ref=`). It stores the partner's code, not data about you. The latest link replaces the previous one.

### Analytics (only with your consent)

We use **Google Analytics 4**, loaded through **Google Tag Manager**, both from Google LLC, to understand how many people visit each page and which steps they complete (for example, creating an account or choosing a plan). We never send them your email, your name, your phone number or anything you type. These cookies are only set after you accept analytics:

| Cookie     | Purpose                                                      | Duration |
|------------|--------------------------------------------------------------|----------|
| `_ga`      | Distinguishes one visitor from another (a random identifier) | 2 years  |
| `_ga_<id>` | Keeps that visitor's session state                           | 2 years  |

Source: [Google Analytics cookie usage on websites](https://support.google.com/analytics/answer/11397207) and [How Google uses cookies](https://policies.google.com/technologies/cookies). Google processes this data under its [privacy policy](https://policies.google.com/privacy).

### Advertising (only with your consent)

We don't use any advertising cookies today. If we start measuring our Google ads, we will only do so with your consent to advertising, and we will list those cookies here first.

## Changing Your Choice

You can change or withdraw your consent at any time from **"Cookie preferences"**, in the website footer or in your account menu inside the platform. If you withdraw consent to analytics, we stop using Google Analytics and delete its `_ga` cookies from this site.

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

Before the first message, the widget shows a notice stating that the person is chatting with an artificial intelligence, that the conversation is stored, and that it is processed by third-party providers, with a link to our Privacy Policy and, if the customer has set one, to theirs. This notice does not depend on cookie preferences.

## Third-Party Content

Some features load content from third parties, which may use their own cookies or similar technologies under their own policies:

- **Cloudflare Turnstile:** Protects our forms against spam. It processes technical data from your browser to tell people from bots. See [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/).
- **YouTube videos:** Some help guides include videos. The player loads in YouTube's privacy-enhanced mode and only after you click play; until then, nothing is loaded from YouTube. See [Google's privacy policy](https://policies.google.com/privacy).

## What We Do NOT Use

- No analytics cookies without your consent
- No advertising or retargeting cookies (see "Advertising" above)
- No social media tracking cookies
- No third-party cookies, except Google Analytics when you accept it and those that third-party content may set once you choose to load it (see above)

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
