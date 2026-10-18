/** Legal documents, English text. DRAFT: the service owner reviews and approves it with a lawyer. */
// Imported by scripts/legal-import.ts from ../docs/legal; edit the Markdown there and import again.
import type { LegalSet } from "./types.ts";

export const legalEn: LegalSet = {
  offer: {
    title: "Public Offer",
    summary: "The terms on which we give access to Gargona: the free version, subscriptions, credits and Founders.",
    sections: [
      {
        id: "terms",
        title: "Definitions",
        body: [
          {
            list: [
              "Provider (called the Company in the section \"Regions and third-party services\") — ARTIFICIUM [full legal name and legal form], the rights holder of Gargona: before an LLC is registered, [full name of the individual]; after that, the LLC.",
              "User — a person with full legal capacity who has accepted this offer. A User acting for a company confirms that they may accept the offer on its behalf.",
              "Gargona, the Service — the desktop program (the \"studio\"), the website with the account area, the Telegram bot and Mini App, and the Provider's cloud services.",
              "Account area — the User's personal account on the Gargona website.",
              "Own brain — an AI model the User connects themselves: their own Claude subscription, their own AI provider key or a local model.",
              "Cloud brain — an AI model the Provider supplies through its own accounts with providers.",
              "Third-party services — AI models and services of third parties that the User connects themselves or uses through the Provider's cloud services.",
              "Plan — a set of features and limits described on the Pricing page.",
              "Credits — the internal unit of account for generations and cloud tasks. Credits are not money, cannot be exchanged for money and cannot be transferred to other accounts.",
              "Creative task — one \"brief → result\" cycle of the cloud brain within the budget stated on the Pricing page.",
              "Licence — the electronic access key the website issues to the app on a linked device.",
              "Key — a code that activates a plan, a period or credits; keys are issued only by the Provider.",
            ],
          },
        ],
      },
      {
        id: "subject",
        title: "Subject of the offer",
        body: [
          "The Provider grants the User a simple non-exclusive licence to the Gargona program and access to cloud services within the chosen plan, and the User pays for paid plans, credits and Founders.",
          "The program may be used on at most [2] devices at the same time. Devices are unlinked in the Account area.",
          "The exclusive rights to the program, its design, texts and guides belong to the Provider. The licence does not allow copying, selling, renting out or transferring the program to third parties, or decompiling it, except where the law expressly allows.",
        ],
      },
      {
        id: "accept",
        title: "Acceptance",
        body: [
          "The offer is accepted when the User clicks \"I accept\" at the first launch of the program or at sign-up, pays for a plan, credits or Founders, or activates a key ([article of the Civil Code of the Republic of Uzbekistan on public offer and acceptance — to be confirmed by a lawyer]).",
          "By accepting the offer, the User confirms that they have read it, the Privacy Policy, the Refund Terms, the Content Rules and \"How we use AI\", and that they are at least [16] years old.",
        ],
      },
      {
        id: "free",
        title: "Free version and trial",
        body: [
          {
            list: [
              "Free version: editing, motion, speech recognition and checks on the User's computer with their own brain; export up to 1080p with a 2-second \"Made with Gargona\" end card at the end of the video. There is no watermark over the picture.",
              "Studio trial — 7 days of Studio's local features, once per account and per computer. No bank card is needed and nothing is charged afterwards.",
              "A trial video on the cloud brain and 30 trial credits for the Provider's models are given once, after the User confirms Telegram or a phone number. When the monthly budget for trial videos is used up, the trial video waits in a queue.",
            ],
          },
        ],
      },
      {
        id: "beta",
        title: "Beta and its limits",
        body: [
          "Until the public launch the Service is a beta: features and the interface may change, and some features may contain errors or be switched off for a while. Prices and limits change only under the section \"Changes to prices and limits\".",
          "During the beta the Provider may limit the number of participants, generations, cloud tasks and cloud storage, queue requests and, after notice in the bot or the Account area, reset test data in the cloud. Projects on the User's computer are not affected.",
          "Tester keys are issued only by the Provider. Testers give feedback voluntarily; the Provider may use it to improve the Service without payment.",
          "There is no availability guarantee during the beta. The refund rules and the credit refunds for failed generations apply during the beta as well.",
        ],
      },
      {
        id: "payment",
        title: "Plans and payment",
        body: [
          "Plans, prices, limits and fair-use rules are listed on the Pricing page. The price is fixed at the moment of payment; the buyer's local tax, if any, is shown before payment.",
          "Payment is possible only in the Account area on the website. The desktop program does not take money: the \"Buy\", \"Top up\" and \"Manage subscription\" buttons open the Account area. The exception is Telegram: in the bot and the Mini App, credit packs are sold for Telegram Stars under Telegram's rules.",
          "Payments are processed by payment providers ([list of connected checkouts]). The Provider does not receive or store bank card data. The checkout and currency depend on the payment method the User chooses.",
          "Payment from Russia and Belarus is not available yet. The free version and all features on the computer work there.",
          "A subscription, credits or Founders take effect as soon as the checkout confirms the payment.",
        ],
      },
      {
        id: "prices",
        title: "Changes to prices and limits",
        body: [
          {
            list: [
              "Plan price. A price increase applies to new subscribers. A current subscriber keeps their price for 12 months from the date of the increase, and an annual subscriber also for one more renewal at the old price. The Provider gives at least 30 days' notice of a change to a plan price; a period already paid continues at the old price.",
              "Cloud limits in the first 3 months. The packs of creative tasks and credits of the cloud version (Cloud) may change during the first 3 months after its launch; the Provider gives at least 14 days' notice.",
              "Limits after that. The limits of current subscribers are not reduced without at least 30 days' notice. If limits are reduced, current subscribers keep their previous limits for 6 months.",
              "Model prices in credits. The Provider gives at least 30 days' notice of an increase. If a model supplier raises its price without warning, the new price in credits takes effect after 7 days, and the Provider covers the difference for those days. A decrease applies immediately.",
              "Notices are posted in the Account area and sent to the account's contacts (bot or email).",
            ],
          },
        ],
      },
      {
        id: "renewal",
        title: "Auto-renewal",
        body: [
          "A subscription renews automatically only if the User has separately agreed to it (the checkbox is not pre-ticked), and only through checkouts where cancelling really stops the charges. Otherwise single periods without automatic charges are sold.",
          "Renewal can be cancelled at any time with one \"Cancel renewal\" button in the Account area or in the bot; access stays until the end of the paid period. A reminder comes 7 days before a yearly subscription renews.",
          "If a renewal charge fails, access stays in full for 7 days. From day 8 the subscription's cloud features are paused while local features work until the licence expires; subscription credits are kept frozen for 30 days, after which the subscription closes.",
        ],
      },
      {
        id: "credits",
        title: "Credits and creative tasks",
        body: [
          {
            list: [
              "The price of a generation in credits and the Provider's markup are shown before it starts. When a provider reports a price and a time, Gargona shows them before the start.",
              "Subscription credits roll over to the next month, up to two monthly allowances; after cancellation they remain valid until the end of the paid period. Pack credits do not expire and stay after a subscription is cancelled. Bonus credits are valid for the period stated when they are granted.",
              "Credits are spent by expiry date; with the same date — bonus first, then subscription, then pack credits.",
              "Creative tasks of the cloud brain are a monthly allowance of the plan and do not roll over. When the work reaches the task budget, the cloud brain stops at the nearest safe step and asks whether to spend one more task.",
            ],
          },
        ],
      },
      {
        id: "defects",
        title: "Failed generations",
        body: [
          {
            list: [
              "Credits are refunded without a request when a generation fails through the provider or the system: an error, a timeout, an empty or broken file, a wrong length or format, and defects that Gargona's objective checks detect with the stated accuracy (flicker, distorted text and the like).",
              "On premium models one free regeneration follows a defect; if it is defective too, the credits are refunded.",
              "Premium models have a \"Defect\" button. A person reviews such requests within 2 business days.",
              "A result the User simply does not like is not a defect: regenerations for taste are paid.",
            ],
          },
        ],
      },
      {
        id: "founders",
        title: "Founders",
        body: [
          "Founders is sold only in the Account area during the presale, until 07.03.2027, 23:59 Tashkent time, within the edition size stated on the Pricing page.",
          "\"Forever\" means: everything that works on the computer, in the latest version of Gargona released while the Service operates. Without a connection to the server, local features work for up to [60] days in a row.",
          "If the Provider stops operating the Service, Founders members receive a perpetual offline licence or a build without licence checks, and can export their projects.",
          "The cloud part of Founders lasts 24 months from the start of access; after that, the free-version level or a separate cloud subscription for members on the terms of the Pricing page.",
          "The rules of Anthropic and other providers may change how Claude and other models are connected. Such changes do not stop local features from working.",
        ],
      },
      {
        id: "keys",
        title: "Keys",
        body: [
          {
            list: [
              "Keys are issued only by the Provider. Before activation the Account area shows what the key gives and which account it will go to; the key is activated only after the User clicks.",
              "A key is activated once and is bound to an account. Keys may not be sold, exchanged or published.",
              "The Provider may revoke a key obtained or used in breach of these rules; access through it then ends.",
            ],
          },
        ],
      },
      {
        id: "third-party",
        title: "Claude and third-party services",
        body: [
          "The User chooses the brain: their own brain (their own Claude subscription through Claude Desktop or Claude Code, their own AI provider key, a local model) or the Provider's cloud brain under the plan. The own brain is not included in Gargona's price and is paid to its provider separately.",
          "Images, video, voice, music and 3D are created through the Provider's models and third-party providers via the Gargona gateway — for credits — or through services the User connects with their own accounts (MCP heads), on the terms and prices of those services. The Provider charges nothing for calls to services on the User's own accounts.",
          "The Provider is not responsible for the availability, quality or prices of third-party services. How third-party services work in different countries is described in the section \"Regions and third-party services\".",
        ],
      },
      {
        id: "regions",
        title: "Regions and third-party services",
        body: [
          "1. Gargona works with AI models and services of third parties (hereinafter, third-party services), for example Anthropic (Claude), OpenAI, Google, ElevenLabs, Tripo. The user connects them themselves — with their own accounts, subscriptions or keys — or uses them through the Company's cloud services.",
          "2. Third-party services work under their own terms. Some of them do not serve users who are located in certain countries and regions. For example, under Anthropic's supported regions policy, in force from 12.11.2026, Claude may not be used while located in Russia or Belarus, including through services of other companies.",
          "3. The Company does not limit which third-party services the user connects with their own accounts, subscriptions and keys. By connecting such a service, the user:",
          {
            list: [
              "a) checks and complies with the terms of that service and the laws of their country and of the country where they are located;",
              "b) understands that the provider may block or close their account, delete the data in it and not refund money;",
              "c) bears this risk themselves. The Company is not liable for the blocking, closing or restriction of the user's accounts with third parties, or for the loss of data in them or money paid to third parties, unless caused by the Company's breach of this offer.",
            ],
          },
          "4. The Company does not help to circumvent restrictions of third-party services, gives no instructions and does not advise on ways to circumvent them: changing region, tools for bypassing blocks, other people's or foreign means of payment, other people's accounts.",
          "5. Cloud services that the Company provides through its own accounts with providers (the cloud brain, generation through the Gargona gateway, cloud rendering, YouTube API features, etc.) are provided within the terms of those providers and sanctions rules. If the user is located where a provider does not operate, the Company fulfils the request through another provider or model — marked in the result — or reports that the service is not available there yet. The Company determines the location by the country the user stated, the country of the payment method and the country of the IP address at the time of the request. The IP address itself is not stored.",
          "6. The user does not give the Company a false country of location in order to receive the services of p. 5 through a provider that does not operate in their country. In case of a breach the Company fulfils such requests through other providers, and in case of a repeated breach may suspend cloud services or terminate the contract (refunds — under the section \"Refunds\").",
          "7. The Company's cloud brain may not be used on the instructions of a company registered in a country that Anthropic does not support, or controlled by persons from there.",
          "8. Gargona may not be used in territories under comprehensive sanctions (the list is in the appendix to the offer). There the Company does not sell access, open accounts or provide cloud services.",
          "9. The \"Where things work\" table: which of the Company's cloud services go through which providers in which regions; links to the providers' rules; date of the last check.",
        ],
      },
      {
        id: "youtube",
        title: "YouTube",
        body: [
          "Gargona features that work through YouTube API Services (Google sign-in for your own channel, analytics of your own videos, information about public videos, uploading a finished video to your own channel) are subject to the YouTube Terms of Service: https://www.youtube.com/t/terms. By using them, the User agrees to these terms.",
          "Gargona does not download or store YouTube audio or video. Another creator's video is added to a project as a link marker with timecodes and watched in the official embedded player; markers never go into exports or uploads.",
          "A video is uploaded to YouTube only after the User confirms that specific video: title, description, visibility and publishing time.",
          "How Google processes data is described in the Google Privacy Policy: http://www.google.com/policies/privacy. Gargona's access to a Google account can be revoked at https://security.google.com/settings/security/permissions.",
        ],
      },
      {
        id: "user",
        title: "User obligations",
        body: [
          "The User undertakes:",
          {
            list: [
              "to follow the Content Rules;",
              "not to give access to the account or the licence to third parties;",
              "not to circumvent the program's technical protection, limits or licence checks, and not to interfere with the website and cloud services;",
              "not to state a false country of location and not to impersonate another person;",
              "not to use the Service to break the law or the rights of others, including copyright;",
              "to be responsible for the material they upload, create and publish.",
            ],
          },
        ],
      },
      {
        id: "content",
        title: "User material",
        body: [
          "Projects and media files are stored on the User's device. The Provider acquires no rights to the User's material or the results of their work.",
          "Files the User sends to cloud generation and rendering are kept in the Provider's cloud for a limited time (Privacy Policy, section \"Where and how long data is stored\") and are used only for those services.",
          "Third-party material enters a project only by the User's decision. The User states the source of a file and the legal basis (licence, permission, quotation) and warrants that they hold the rights. Results of generations are also used under the terms of the model's provider.",
        ],
      },
      {
        id: "complaints",
        title: "Copyright complaints",
        body: [
          "Complaints about infringement are accepted at [address for copyright complaints]; the procedure is described in the Content Rules. The Provider replies within 2 business days.",
          "On a substantiated complaint the Provider removes the disputed material from its cloud services (Hub links, cloud files, uploads on the file transfer page). For a repeat infringer the Provider blocks cloud services and Hub pages and may terminate the contract (section \"Suspension and termination\").",
        ],
      },
      {
        id: "liability",
        title: "Liability",
        body: [
          "The Service is provided \"as is\". The Provider makes reasonable efforts to keep it working, but does not guarantee that it is free of errors.",
          "The Provider's liability is limited to the amount the User paid the Provider during the last [12] months, unless the law provides otherwise.",
          "The Provider is not liable for losses caused by failures of third-party services, internet providers or the User's equipment, or for third-party providers' decisions about the User's accounts (section \"Regions and third-party services\").",
          "These limitations do not apply where the law of the User's country does not allow them.",
        ],
      },
      {
        id: "termination",
        title: "Suspension and termination",
        body: [
          "The User may stop using the Service at any time and delete the account in the Account area. Deletion takes effect after 7 days and can be cancelled until then.",
          "The Provider may suspend cloud services or terminate the contract for a material or repeated breach of the offer or the Content Rules, after warning the User where the breach can be remedied. A repeat infringer is a User against whom [3] substantiated copyright complaints have been received within [12 months]; the Provider blocks their cloud services and Hub pages and may terminate the contract.",
          "On termination, money for the unused period is refunded under the Refund Terms unless the law requires otherwise. The free version on the computer is not switched off.",
        ],
      },
      {
        id: "refunds",
        title: "Refunds",
        body: [
          "The refund procedure is set out in the Refund Terms, which form part of this offer.",
        ],
      },
      {
        id: "changes",
        title: "Changes",
        body: [
          "The Provider may change the offer by publishing a new version on the website at least [10] days before it takes effect. Prices and limits change under the section \"Changes to prices and limits\": the Provider announces an increase of a plan price or of a model price in credits at least 30 days in advance. The price of a period already paid does not change.",
          "A User who does not agree with the new version may cancel renewal and request a refund under the Refund Terms.",
        ],
      },
      {
        id: "law",
        title: "Governing law and disputes",
        body: [
          "The relations of the parties are governed by the law of [the Republic of Uzbekistan — to be confirmed by a lawyer]. Disputes are settled by negotiation and, failing that, in the court at the Provider's location, unless the law provides for another jurisdiction.",
          "A User who is a consumer keeps the rights given by the mandatory law of their country of residence.",
        ],
      },
      {
        id: "contacts",
        title: "Details and contacts",
        body: [
          {
            list: [
              "Provider: ARTIFICIUM [full legal name and legal form]",
              "[Tax or other registration number]",
              "Address: [address]",
              "Email: [email address]",
              "Copyright complaints: [address for copyright complaints]",
              "Telegram: [@support]",
            ],
          },
        ],
      },
      {
        id: "sanctions",
        title: "Appendix 1. Territories under comprehensive sanctions",
        body: [
          "Gargona may not be used in territories under comprehensive sanctions (p. 8 of the section \"Regions and third-party services\"): Cuba, Iran, North Korea, Crimea and Sevastopol, the so-called DNR and LNR, and [the occupied parts of Ukraine's Kherson and Zaporizhzhia regions — to be confirmed by a lawyer].",
          "In addition, the Provider does not sell access or provide cloud services where its infrastructure providers do not allow them; at present this also includes Syria. The list is checked against the Provider's registry of providers; date of the last check: [date of the last check].",
        ],
      },
      {
        id: "where",
        title: "Appendix 2. Where things work",
        body: [
          "The table for p. 9 of the section \"Regions and third-party services\". Date of the last check: [date of the last check].",
          {
            list: [
              "Cloud brain — Anthropic (Claude). Where Anthropic does not operate, including Russia and Belarus, a cloud brain on open models once it is available; until then cloud tasks are not available there. Rules: [link to Anthropic's supported regions policy].",
              "Generation of images, video, voice and music through the Gargona gateway — the Provider's models on its own servers and third-party providers (OpenAI, Google, ElevenLabs, BytePlus and others). Where a provider does not operate, a similar model of the Provider, noted in the clip's passport. Rules: [links to the providers' rules].",
              "Cloud rendering — [cloud computing provider]; not started where its terms exclude it.",
              "YouTube API features — Google; they do not work in the territories of Appendix 1; for Russia and Belarus — [after the lawyer's answer].",
              "Payment — [list of connected checkouts]; not available yet from Russia and Belarus.",
            ],
          },
        ],
      },
    ],
  },
  privacy: {
    title: "Privacy Policy",
    summary: "What data we receive, why, whom we share it with and how you can control it.",
    sections: [
      {
        id: "operator",
        title: "Who processes the data",
        body: [
          "The personal data operator is ARTIFICIUM [full legal name and legal form]; contacts are at the end of this document. This policy follows the Law of the Republic of Uzbekistan \"On Personal Data\" and the personal data laws of the countries where users are located ([list of applicable laws — to be confirmed by a lawyer]).",
        ],
      },
      {
        id: "data",
        title: "What data we receive",
        body: [
          {
            list: [
              "account: Telegram data at sign-in (ID, name, username, profile photo) or an email address;",
              "payments: plan, amount, status and payment number, the country of the payment method — without card data;",
              "devices: computer name, operating system, program version and a technical device identifier to bind the licence;",
              "country: the country you stated, the country of your payment method and the country of your IP address at the time of a cloud task, payment, sign-in or licence check. The website finds the country of an IP address in its own local database, without asking third-party services (IP geolocation by DB-IP, https://db-ip.com). The IP address itself is not stored for this; the country of the IP address is kept only in an «I am not in Russia — check» request;",
              "confirmation of the section \"Regions and third-party services\": text version, date, account or a random installation ID — without the IP address;",
              "waitlist and price survey: country, language, role, whether you have your own Claude subscription, your price answer, the source tag and an email address for the beta invitation. If you stated Russia or Belarus, no email or other contact is stored;",
              "cloud services: prompts, files you sent to cloud generation, rendering or a cloud task, and their results — only when you use these services;",
              "credit and cloud task log: what was run, on which model, what it cost and how it ended;",
              "support requests: messages in the support bot and by email;",
              "beta telemetry: crash reports and feature usage without project content — only if it is on; for users in Russia and Belarus it is off by default;",
              "YouTube API Services data — see the section \"YouTube data\";",
              "technical data: IP address, browser type and request times in security logs;",
              "the interface language you chose.",
            ],
          },
        ],
      },
      {
        id: "not-collected",
        title: "What we do not collect",
        body: [
          {
            list: [
              "bank card data: payment happens on the payment provider's page;",
              "projects and media files on your computer: they stay with you until you send a file to a cloud service yourself;",
              "your conversations with your own brain: when you connect your own Claude subscription, your own key or a local model, requests go directly to the provider under your account and its rules, and the usage log is kept on your computer;",
              "YouTube audio and video: Gargona does not download or store them.",
            ],
          },
        ],
      },
      {
        id: "purpose",
        title: "Why we use the data",
        body: [
          {
            list: [
              "to let you sign in and manage your plan;",
              "to issue and check the licence on your devices;",
              "to take payments, send receipts and comply with the law;",
              "to run cloud tasks and generations and choose a provider that works in your region;",
              "to protect the service from abuse;",
              "to invite you to the beta and understand which prices and plans are needed;",
              "to answer requests and handle refunds, defects and copyright complaints;",
              "to improve the service from telemetry without project content, if telemetry is on.",
            ],
          },
        ],
      },
      {
        id: "basis",
        title: "Legal bases",
        body: [
          "We process data to perform the contract (the offer), on the basis of your consent (telemetry, the waitlist, transfer of data abroad) and where the law provides for it. You can withdraw consent in the settings or by writing to us; without some data further use of the service may become impossible.",
        ],
      },
      {
        id: "sharing",
        title: "Whom we share data with",
        body: [
          {
            list: [
              "payment providers — as needed for payment: [list of connected checkouts];",
              "Telegram — for sign-in, the bot and the Mini App;",
              "an email service — for sign-in links and notifications: [name];",
              "the website's hosting provider: [name, country];",
              "the cloud brain provider Anthropic (USA) — the request and project context of a cloud task; where Anthropic does not operate, another cloud brain provider once it is available: [name, country];",
              "generation providers — the prompt and input files of a specific generation: models on the Provider's own servers ([GPU provider, country]) and third-party providers (OpenAI, Google, ElevenLabs, BytePlus and others; the list is in Appendix 2 of the offer);",
              "cloud file storage: [name, country].",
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
          "You can disconnect the channel on the Hub page: the connection data is deleted at once. You can also revoke access in your Google account (https://security.google.com/settings/security/permissions) — then we delete the data at the next check, within 30 days at the latest. How Google processes data is described in the Google Privacy Policy: http://www.google.com/policies/privacy.",
          "By using YouTube features in Gargona you agree to the YouTube Terms of Service: https://www.youtube.com/t/terms.",
        ],
      },
      {
        id: "give",
        title: "Data of creators on the file transfer page",
        body: [
          "When the file transfer page (/give) is launched — where a video's creator sends the source file and grants permission — we will store the creator's name, email, time and the permission record. This is needed to prove the legal basis of use. The record is kept while the video is in the user's project and for [period] after; it can be deleted on request to [email address] unless it is needed to defend against claims.",
        ],
      },
      {
        id: "storage",
        title: "Where and how long data is stored",
        body: [
          {
            list: [
              "Data is stored on servers of [provider, country]. [Requirement of art. 27¹ of the Law of the Republic of Uzbekistan \"On Personal Data\" on storing data of Uzbek citizens — name a server in Uzbekistan or the legal basis; to be confirmed by a lawyer.]",
              "Account data is kept while the account exists and deleted within [30] days after the account is deleted; payment records — as long as the law requires.",
              "Files of cloud generation and rendering are kept for 30 days (originals in the free online version — 7 days); after a subscription ends, cloud files are read-only and downloadable for 30 days, then deleted.",
              "Security logs — up to [90] days. Confirmations of the section \"Regions and third-party services\" — while the account exists and [3 years] after.",
              "Waitlist entries — until sales start and [6 months] after; price survey answers are not linked to contacts.",
            ],
          },
        ],
      },
      {
        id: "transfer",
        title: "Transfer of data abroad",
        body: [
          "Some recipients in the section \"Whom we share data with\" are outside Uzbekistan and the user's country, including in the USA. Data is transferred to perform the contract and with your consent, which you give by accepting this policy, [in the manner required by law, including art. 27¹ of the Law of the Republic of Uzbekistan \"On Personal Data\" — to be confirmed by a lawyer].",
        ],
      },
      {
        id: "cookies",
        title: "Cookies",
        body: [
          "The website uses only necessary cookies: a session cookie for sign-in and a cookie for the chosen language. There are no advertising or analytics trackers on the website. The website counts visits with its own counter without cookies: only the day, the page and the referring source in general form — without the IP address or any visitor identifier; when the browser sends a «Do Not Track» or «Global Privacy Control» signal, the visit is not counted.",
        ],
      },
      {
        id: "rights",
        title: "Your rights",
        body: [
          "You can find out what data about you is stored, correct it, export it, delete your account or withdraw consent. Write to [email address] or to support in Telegram — we reply within 10 business days.",
        ],
      },
      {
        id: "children",
        title: "Children",
        body: [
          "Gargona is not intended for people under [16]. If we learn that an account was created by a child under that age, we delete its data.",
        ],
      },
      {
        id: "security",
        title: "How we protect data",
        body: [
          "The connection to the website is encrypted (HTTPS). Sign-in tokens and licence keys are stored only as hashes. Only those who need data to run the service have access to it.",
        ],
      },
      {
        id: "changes",
        title: "Changes to this policy",
        body: [
          "We publish a new version on this page with its date. We announce material changes in our Telegram channel or by email.",
        ],
      },
      {
        id: "contacts",
        title: "Contacts",
        body: [
          {
            list: [
              "Operator: ARTIFICIUM [full legal name and legal form]",
              "Email: [email address]",
              "Telegram: [@support]",
            ],
          },
        ],
      },
    ],
  },
  refunds: {
    title: "Refund Terms",
    summary: "How to cancel renewal and when we refund money.",
    sections: [
      {
        id: "trial",
        title: "Free first",
        body: [
          "The free version has no time limit, and every account has a 7-day Studio trial. Try the studio before paying: no card is needed.",
        ],
      },
      {
        id: "cancel",
        title: "Cancelling renewal",
        body: [
          "Renewal is cancelled at any time with one \"Cancel renewal\" button in the Account area or in the bot. Nothing more is charged, and access stays until the end of the paid period. If you cancelled in the payment provider's interface, we send the same confirmation and, if you qualify, offer a refund.",
        ],
      },
      {
        id: "rules",
        title: "When we refund money",
        body: [
          {
            list: [
              "a credit pack with nothing spent — in full within 14 days;",
              "the first payment of a monthly subscription — in full within 7 days if the most used limit (tasks, credits, rendering) is less than 20 % used;",
              "a yearly subscription — within 14 days minus what was used at the monthly price, if the checkout allows partial refunds; if not — in full within 14 days with less than 20 % used;",
              "Founders (forever and \"Year\") — in full within 14 days if less than 20 % of the bonus credits were spent; otherwise what was spent is deducted at the credit pack price; no refund after 14 days;",
              "a pack bought with Telegram Stars — only if nothing was spent from it, in Stars through Telegram.",
            ],
          },
        ],
      },
      {
        id: "shown",
        title: "The right to a refund is shown in advance",
        body: [
          "The right to a refund is shown on the Plan page before purchase, and the exact amount before you press the refund button. The server calculates the amount by these rules.",
        ],
      },
      {
        id: "limits",
        title: "Limits",
        body: [
          "A refund is given no more than once per account, Telegram ID and confirmed email. After a refund, access and credits from that purchase end at once.",
        ],
      },
      {
        id: "our-fault",
        title: "If the service did not work through our fault",
        body: [
          "If you could not use the studio because of a failure on our side, we extend access for that time or refund money proportionally.",
        ],
      },
      {
        id: "errors",
        title: "Double or mistaken charge",
        body: [
          "If money was charged twice or by mistake, we refund the extra amount in full.",
        ],
      },
      {
        id: "defects",
        title: "Failed generations",
        body: [
          "For failed generations credits are refunded, not money — under the section \"Failed generations\" of the offer. A result you do not like is not a defect.",
        ],
      },
      {
        id: "how",
        title: "How to request a refund",
        body: [
          {
            list: [
              "In the Account area: \"Cancel renewal\" → \"Refund\", if an amount is shown.",
              "Or write to support: [email address] or [@support] in Telegram. Include the account's Telegram or email, the date and amount of the payment.",
              "Money is returned by the method you paid with. The time depends on the payment provider, usually up to 10 business days.",
            ],
          },
        ],
      },
      {
        id: "law",
        title: "Your statutory rights",
        body: [
          "These terms do not limit the rights that the consumer protection law of your country gives you.",
        ],
      },
    ],
  },
  content: {
    title: "Content Rules",
    summary: "What may not be created or published with Gargona, and how to report an infringement.",
    sections: [
      {
        id: "scope",
        title: "Scope",
        body: [
          "These rules apply to everything the User creates, uploads and publishes with Gargona: cloud generations and tasks, files in the cloud, Hub pages, the bot and uploads to platforms. The Provider does not look at projects on the User's computer.",
        ],
      },
      {
        id: "prohibited",
        title: "What is prohibited",
        body: [
          {
            list: [
              "any sexual material involving minors, including generated material;",
              "sexual material with real people without their consent, and imitations of real people's appearance or voice made to deceive or harm;",
              "calls for violence, terrorism, extremism and incitement to hatred;",
              "fraud, phishing, fake documents and reviews presented as genuine;",
              "infringement of copyright and related rights, trademarks and a person's right to their image;",
              "harassment and disclosure of other people's personal data;",
              "instructions for making weapons capable of mass harm;",
              "material prohibited by the law of the User's country or the country of publication.",
            ],
          },
        ],
      },
      {
        id: "providers",
        title: "Providers' rules",
        body: [
          "Generations through the Gargona gateway are also subject to the model providers' usage policies and moderation. A provider may reject a request; Gargona then shows the refusal and the credits are refunded as for a provider error.",
        ],
      },
      {
        id: "ai-label",
        title: "AI labels",
        body: [
          "Gargona records the origin of every generated clip in the clip's passport. The User labels realistic material created or altered by AI wherever platform rules or the law require it.",
        ],
      },
      {
        id: "sources",
        title: "Other people's material",
        body: [
          "Other people's videos, music and images may be used only with the rights to them. A YouTube video is added as a link marker to the official player, not as a file. The User states the source of a file and the legal basis (licence, permission, quotation).",
        ],
      },
      {
        id: "complaints",
        title: "Copyright complaints",
        body: [
          {
            list: [
              "Send complaints to [address for copyright complaints].",
              "Include: who you are and on whose behalf you act; which work is infringed; where the disputed material is (a link or ID); why its use infringes rights; your contact details; a statement that the information is accurate and that you act in good faith.",
              "We reply within 2 business days. On a substantiated complaint we remove Hub links, cloud files and uploads on the file transfer page, and notify the User, who may send a reasoned objection.",
            ],
          },
        ],
      },
      {
        id: "repeat",
        title: "Repeat infringers",
        body: [
          "If [3] substantiated copyright complaints against a User are received within [12 months], the Provider blocks their cloud services and Hub pages and may terminate the contract (offer, section \"Suspension and termination\").",
        ],
      },
      {
        id: "moderation",
        title: "How we review",
        body: [
          "Requests to generation models are checked by the providers' moderation. Material that has been reported is reviewed by a person. We do not look at projects on the User's computer.",
        ],
      },
      {
        id: "report",
        title: "How to report a violation",
        body: [
          "Violations of these rules can be reported to [email address] or the support bot [@support].",
        ],
      },
    ],
  },
  ai: {
    title: "How We Use AI",
    summary: "Which models work in Gargona, what they see and who makes the decisions.",
    sections: [
      {
        id: "brain",
        title: "Gargona's brain",
        body: [
          "Decisions about editing, motion and sound in Gargona are made by an AI brain — Claude (Anthropic) or another model the User connected. The brain works through Gargona's tools: every change it makes is visible in the project and can be undone.",
        ],
      },
      {
        id: "modes",
        title: "Own brain and cloud brain",
        body: [
          {
            list: [
              "Own brain — the User's Claude subscription, AI provider key or local model. Requests go directly to the provider under the User's account; the Provider does not see them.",
              "Cloud brain — a model the Provider supplies through its own accounts: Claude through Anthropic and, where Anthropic does not operate, another model with a note once it is available.",
            ],
          },
        ],
      },
      {
        id: "what-sees",
        title: "What the brain sees",
        body: [
          "The brain receives what the task needs: the timeline, transcripts, frames it asked for, media details and project notes. It can write only inside the project folder; to change files outside it, spend money or run code that goes online, it asks the User.",
        ],
      },
      {
        id: "generation",
        title: "Generations",
        body: [
          "Images, video, voice, music and 3D are created by models listed in Gargona together with their provider and price. The model, provider and prompt of every generation are recorded in the clip's passport.",
        ],
      },
      {
        id: "judge",
        title: "\"Master's Eye\"",
        body: [
          "Gargona checks videos for defects: text outside the frame, clicks and clipping in the sound, black and frozen frames and more. Simple checks run on the computer; a detailed review is done by the brain. Reports are marked as automatic, and any finding can be marked \"This is intentional\".",
        ],
      },
      {
        id: "training",
        title: "Model training",
        body: [
          "The Provider does not use the User's projects to train models and does not pass them on for that. Under the API terms of the cloud brain and generation providers, request data is not used to train their models ([check with each provider before publishing]).",
        ],
      },
      {
        id: "limits",
        title: "Limitations",
        body: [
          "AI makes mistakes. Check the result before publishing: the User is responsible for what they publish. Gargona offers templates and presets only on request or in the \"Fast\" mode.",
        ],
      },
      {
        id: "human",
        title: "Decisions stay with people",
        body: [
          "Only a person publishes a video: the User confirms each upload to a platform. The source and legal basis of other people's material are also stated by a person — the brain may suggest them but cannot record them.",
        ],
      },
    ],
  },
};
