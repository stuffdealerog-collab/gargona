/** Legal documents, English text. DRAFT: the service owner reviews and approves it with a lawyer. */
import type { LegalSet } from "./types.ts";

export const legalEn: LegalSet = {
  offer: {
    title: "Terms of service (public offer)",
    summary: "The terms on which we give you access to the Gargona studio by subscription.",
    sections: [
      {
        id: "terms",
        title: "Definitions",
        body: [
          {
            list: [
              "Provider: ARTIFICIUM [full legal name and legal form], the publisher and rights holder of Gargona, who gives access to the Service.",
              "User: a person with full legal capacity who has accepted this offer.",
              "Gargona, the Service: the Windows program (“the studio”) and the website with an account area where the subscription is managed and the licence is issued.",
              "Subscription: the right to use the Service during a paid period: a month, a year or another term of the plan.",
              "Trial: free access to every feature for 7 days, once per account and once per computer.",
              "Licence: the electronic access key that the website issues to the app on a linked device.",
            ],
          },
        ],
      },
      {
        id: "subject",
        title: "Subject of the offer",
        body: [
          "The Provider grants the User a simple non-exclusive licence to use the Gargona program for the subscription term, and the User pays for the subscription under the chosen plan.",
          "The program may be used on no more than [2] devices at a time. Devices are unlinked in the account area.",
          "All exclusive rights to the program, its design and texts belong to the Provider. The licence does not allow copying, selling or passing the program to third parties.",
        ],
      },
      {
        id: "accept",
        title: "Accepting the offer",
        body: [
          "The offer is accepted when the User starts the trial or pays for a subscription (Article 438(3) of the Civil Code of the Russian Federation).",
          "By accepting the offer, the User confirms having read it, the Privacy policy and the Refund terms.",
        ],
      },
      {
        id: "trial",
        title: "Trial",
        body: [
          "The trial lasts 7 days and is available once per account and once per computer. It needs no bank card, and there are no automatic charges after it.",
          "When the trial ends, the studio's features are unavailable until a subscription is paid.",
        ],
      },
      {
        id: "payment",
        title: "Plans and payment",
        body: [
          "Current plans and prices are listed on the Pricing page. The price is fixed at the moment of payment.",
          "Payment happens on the payment provider's page ([list of connected payment providers]). The Provider never receives or stores bank card details.",
          "The subscription starts as soon as the payment provider confirms the payment.",
        ],
      },
      {
        id: "renewal",
        title: "Automatic renewal",
        body: [
          "If a plan renews automatically, the User gives explicit consent to recurring charges at checkout: at the start of each new period, the plan price is charged to the same payment method.",
          "Consent can be withdrawn at any time with the Cancel auto-renewal button in the account area or in the payment provider's interface. After that there are no new charges, and access continues until the end of the paid period.",
          "If a renewal charge fails, access continues for [3] more days and is then paused until payment.",
        ],
      },
      {
        id: "third-party",
        title: "Claude and third-party services",
        body: [
          "Claude features run on the User's own Claude subscription (Anthropic) through Claude Code. That subscription is not included in the Gargona price and is arranged by the User separately.",
          "Images, video, voice, music and 3D are made through third-party services that the User connects personally, under those services' terms and prices.",
          "The Provider is not responsible for the availability, quality or cost of third-party services. When a service reports cost and time, Gargona shows them before anything runs.",
        ],
      },
      {
        id: "user",
        title: "User obligations",
        body: [
          "The User agrees:",
          {
            list: [
              "not to share account access or the licence with third parties;",
              "not to circumvent the program's technical protection or interfere with the website;",
              "not to use the Service to break the law or infringe the rights of others, including copyright;",
              "to take responsibility for the materials they upload, create and publish.",
            ],
          },
        ],
      },
      {
        id: "content",
        title: "User materials",
        body: [
          "Projects and media files are stored on the User's device. The Provider acquires no rights to the User's materials or the results of their work.",
          "Third-party material (other people's videos, music, images) enters a project only by the User's decision. The User alone is responsible for using it and warrants holding the rights to it. For someone else's YouTube video Gargona places a link marker to the official player instead of taking its file.",
        ],
      },
      {
        id: "liability",
        title: "Liability",
        body: [
          "The Service is provided “as is”. The Provider makes reasonable efforts to keep it running smoothly but does not guarantee it is free of errors.",
          "Unless the law provides otherwise, the Provider's liability is limited to the amount the User paid for the current subscription period.",
          "The Provider is not liable for losses caused by failures of third-party services, internet providers or the User's equipment.",
        ],
      },
      {
        id: "refunds",
        title: "Refunds",
        body: ["Refunds are handled under the Refund terms, which form part of this offer."],
      },
      {
        id: "changes",
        title: "Changes to the terms",
        body: [
          "The Provider may change the offer by publishing a new version on the website at least [10] days before it takes effect. The price of a period already paid does not change.",
          "If the User does not agree with the new version, they can cancel the subscription's renewal.",
        ],
      },
      {
        id: "law",
        title: "Governing law and disputes",
        body: [
          "The law of [the Russian Federation] governs the relationship between the parties. Disputes are settled by negotiation and, failing that, in court under the jurisdiction rules set by law.",
        ],
      },
      {
        id: "contacts",
        title: "Provider details and contacts",
        body: [
          {
            list: [
              "Provider: ARTIFICIUM [full legal name and legal form]",
              "[Tax or registration number]",
              "Address: [address]",
              "Email: [email address]",
              "Telegram: [@support]",
            ],
          },
        ],
      },
    ],
  },

  privacy: {
    title: "Privacy policy",
    summary: "What data we collect, why, and how you can control it.",
    sections: [
      {
        id: "operator",
        title: "Who processes your data",
        body: [
          "The personal data operator is ARTIFICIUM [full legal name and legal form]; contacts are at the end of this document. This policy takes into account Russian Federal Law No. 152-FZ “On Personal Data”.",
        ],
      },
      {
        id: "data",
        title: "What data we receive",
        body: [
          {
            list: [
              "Telegram data when you sign in: ID, name, username and profile photo, as provided by Telegram;",
              "your email, if you add one, for sign-in links and receipts;",
              "subscription and payment details: plan, amount, status and payment ID, without card details;",
              "device details: computer name, operating system, app version and a technical device ID;",
              "your country of residence, if you set it in your account, to offer a payment method, currency and tax; the app's features do not depend on it;",
              "waitlist data: country, language, role, whether you have your own Claude subscription, your price answer, the source tag from the link (src) and an email for the beta and launch letter. If you chose Russia or Belarus, we store no email or other contact, only the country and your answers;",
              "price survey answers (four prices), without a name or contact: the link to the waitlist entry is removed after 24 hours and the answer time is rounded to the day;",
              "technical data: IP address, browser type and request times, in security logs;",
              "your chosen interface language.",
            ],
          },
        ],
      },
      {
        id: "not-collected",
        title: "What we don't collect",
        body: [
          {
            list: [
              "bank card details: you pay on the payment provider's page;",
              "your projects, videos and other media files: they stay on your computer;",
              "your conversations with Claude and data from third-party services: these go directly through your own subscriptions and follow those services' policies.",
            ],
          },
        ],
      },
      {
        id: "purpose",
        title: "Why we use data",
        body: [
          {
            list: [
              "so you can sign in and manage your subscription;",
              "to issue and check the licence on your devices;",
              "to take payments, send receipts and meet legal requirements;",
              "to protect the service from abuse;",
              "to invite you to the beta and learn which prices and plans are needed (the waitlist and the price survey);",
              "to answer support requests.",
            ],
          },
        ],
      },
      {
        id: "basis",
        title: "Legal grounds",
        body: [
          "We process data to perform the contract (the offer), on the basis of your consent, and where the law requires it. You can withdraw consent by writing to us; without it, further use of the service may not be possible.",
        ],
      },
      {
        id: "sharing",
        title: "Who we share data with",
        body: [
          {
            list: [
              "payment providers, as much as needed to process a payment;",
              "Telegram, for sign-in and the bot;",
              "an email service, for sign-in link emails;",
              "the hosting provider whose servers run the website: [name, country].",
            ],
          },
          "We do not sell data or share it for advertising.",
        ],
      },
      {
        id: "youtube",
        title: "YouTube data",
        body: [
          "Gargona uses YouTube API Services. What data, why, and how to revoke access is described in detail on the Hub page (/hub).",
          {
            list: [
              "If you connected your own channel with Google sign-in (read-only), we receive the channel title and id, its subscriber, video and view counts, and a list of your videos with their statistics. While the channel is connected we keep only the channel id and title and the Google access key (encrypted); statistics and the video list are requested for display and not stored.",
              "Public data of other people's videos and channels that the app receives through our API gateway when you ask for it (title, channel, duration, publishing date, views, licence, language, whether embedding is allowed, chapters from the description; search results; a public channel's data and the list of its latest videos; top comments — text, likes, reply count and date, without the authors' names) is kept on your computer for no longer than 30 days.",
              "When you ask for it, this data (comments included) is passed to the AI: in Studio mode to the one you connected (usually your own Anthropic account); in the cloud AI to our Anthropic account (USA); for users in Russia and Belarus the cloud AI answers through another provider.",
              "We do not download, cache or store YouTube audio or video; we do not combine data of different channels and do not show your channel's data to other people.",
            ],
          },
          "You can disconnect the channel on the Hub page: the connection data is deleted at once. You can also revoke access in your Google account (https://security.google.com/settings/security/permissions) — then we delete the data at the next check, within 30 days at the latest. How Google processes data is described in the Google Privacy Policy: https://policies.google.com/privacy.",
          "By using YouTube features in Gargona you agree to the YouTube Terms of Service: https://www.youtube.com/t/terms.",
        ],
      },
      {
        id: "storage",
        title: "Where and how long data is stored",
        body: [
          "Data is stored on a server at [provider, country]. [If the operator is in Russia: data of Russian citizens is first recorded in a database located in Russia.]",
          "Account data is kept while the account exists. Payment records are kept as long as the law requires ([period]). Security logs are kept for up to [90] days.",
          "Waitlist entries are kept until sales start and [6 months] after, then deleted. You can have your entry deleted earlier through support. Price survey answers are not linked to any contact and are kept in the overall summary.",
        ],
      },
      {
        id: "cookies",
        title: "Cookies",
        body: [
          "The website uses only necessary cookies: a session cookie for sign-in and a cookie for your chosen language. There are no advertising or analytics trackers.",
        ],
      },
      {
        id: "rights",
        title: "Your rights",
        body: [
          "You can ask what data we hold about you, correct it, delete your account or withdraw consent. Write to [email] or to support on Telegram, and we will reply within 10 working days.",
        ],
      },
      {
        id: "security",
        title: "How we protect data",
        body: [
          "Connections to the website are encrypted (HTTPS). Sign-in tokens and licence keys are stored only as hashes. Only people who need it to run the service have access to data.",
        ],
      },
      {
        id: "changes",
        title: "Changes to this policy",
        body: [
          "We publish each new version on this page with its date. We announce significant changes in our Telegram channel or by email.",
        ],
      },
      {
        id: "contacts",
        title: "Contacts",
        body: [{ list: ["Operator: ARTIFICIUM [full legal name and legal form]", "Email: [email address]", "Telegram: [@support]"] }],
      },
    ],
  },

  refunds: {
    title: "Refund terms",
    summary: "How to cancel renewal and get your money back.",
    sections: [
      {
        id: "trial",
        title: "Free first",
        body: ["Every account has a 7-day trial. Try the studio before you pay; no card is needed."],
      },
      {
        id: "cancel",
        title: "Cancelling renewal",
        body: [
          "You can cancel renewal at any time in your account with the Cancel auto-renewal button. There will be no new charges, and you keep access until the end of the paid period.",
        ],
      },
      {
        id: "first-payment",
        title: "Refund of the first payment",
        body: [
          "If the studio isn't right for you within [14] days of your first payment, contact support and we will refund that payment in full. [The owner sets the period and conditions.]",
        ],
      },
      {
        id: "our-fault",
        title: "If the service failed on our side",
        body: ["If you couldn't use the studio because of a failure on our side, we will extend your subscription by that time or refund you proportionally."],
      },
      {
        id: "errors",
        title: "Double or mistaken charges",
        body: ["If you were charged twice or by mistake, we will refund the extra amount in full."],
      },
      {
        id: "how",
        title: "How to request a refund",
        body: [
          {
            list: [
              "Contact support: [email] or [@support] on Telegram.",
              "Include your account's Telegram or email, and the date and amount of the payment.",
              "Money is returned by the same method you paid with. How long it takes depends on the payment provider, usually up to 10 working days.",
            ],
          },
        ],
      },
      {
        id: "special",
        title: "Special cases",
        body: [
          {
            list: [
              "Payments in Telegram Stars are refunded in Stars through Telegram.",
              "Crypto payments are refunded [by agreement: in the same coin to an address you provide].",
              "Activated GRG keys are non-refundable unless the law requires otherwise. [The owner decides.]",
            ],
          },
        ],
      },
      {
        id: "law",
        title: "Your statutory rights",
        body: ["These terms do not limit the rights that consumer protection law gives you."],
      },
    ],
  },
};
