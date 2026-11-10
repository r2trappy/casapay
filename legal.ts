// DRAFT Privacy Policy and Terms of Service, written from what the app
// actually collects and sends as of 2026-09-23 (see App.tsx, the Edge
// Functions under supabase/functions, and the migrations). NOT reviewed by a
// lawyer. Everything in [square brackets] is a fact only the business can
// fill in (legal entity, contact, DPC registration, retention periods) -
// replace every one and get a Ghana-qualified lawyer's review before public
// launch. Ghana's Data Protection Act, 2012 (Act 843) is the governing law.
//
// Keep this in sync with the code: if a new field, processor, or
// data-sharing path is added, the Privacy Policy section that lists it must
// change in the same commit.

export type LegalDocKind = 'privacy' | 'terms';

export type LegalSection = { heading: string; body: string };

export type LegalDoc = { title: string; lastUpdated: string; sections: LegalSection[] };

const LAST_UPDATED = '[DRAFT - not yet in effect]';

const PRIVACY_POLICY: LegalDoc = {
  title: 'Privacy Policy',
  lastUpdated: LAST_UPDATED,
  sections: [
    {
      heading: 'Who we are',
      body: 'CasaRentPay is operated by [LEGAL ENTITY NAME], [REGISTERED ADDRESS], Ghana ("we", "us"). We are the data controller for the personal data described here, registered with the Data Protection Commission of Ghana under registration number [DPC REGISTRATION NUMBER]. You can contact us about your data at info@casarentpay.com.',
    },
    {
      heading: 'What we collect',
      body:
        'From everyone who signs up:\n' +
        '• Your email address, used to create your account and sign you in.\n' +
        '• Your phone number, if you choose to add one to your profile.\n\n' +
        'From tenants:\n' +
        '• Your first and last name, date of birth, and occupation.\n' +
        '• The room you request and the room you are assigned to, and when.\n' +
        '• Your rent payments: amount, date, status, and the mobile money number and network you paid from.\n' +
        '• A photo of your Ghana Card, if you choose to upload one for identity verification, and its review status.\n\n' +
        'From landlords:\n' +
        '• Your first and last name and an optional profile photo.\n' +
        '• Your properties and rooms: names, locations, photos, and rent amounts.\n' +
        '• The mobile money number you ask us to send withdrawals to, and your withdrawal history.\n\n' +
        'We do not use advertising or analytics trackers, and we do not collect your location.',
    },
    {
      heading: 'Why we use it',
      body:
        '• To create your account and sign you in.\n' +
        "• To connect tenants with landlords: when a tenant requests a room, we share the request with that room's landlord.\n" +
        '• To process rent payments and landlord withdrawals.\n' +
        '• To send rent reminders: SMS messages when rent is due or overdue, and notifications scheduled on your own phone.\n' +
        '• To confirm your age (you must be 18 or older) and, where you upload a Ghana Card, your identity.\n' +
        '• To keep the service secure and meet our legal obligations.\n\n' +
        'We process your data because it is needed to provide the service you signed up for, because you have consented (for example, to uploading a Ghana Card or allowing notifications), or because the law requires it. [LAWYER TO CONFIRM LAWFUL BASES UNDER ACT 843.]',
    },
    {
      heading: 'Who can see your data',
      body:
        'Landlords: if you are a tenant and request a room, the landlord of that property can see your name, phone number, date of birth, and occupation. Once you are assigned a room, your landlord can see your rent payment status for that room.\n\n' +
        "Public: property and room listings, including property photos, are visible to anyone using the app. A landlord's profile photo is stored at a public web address.\n\n" +
        'Your Ghana Card photo is stored privately. Currently only you can access it through the app. [DESCRIBE WHO WILL REVIEW IT - e.g. CasaRentPay staff - ONCE THE REVIEW PROCESS EXISTS.]\n\n' +
        'We do not sell your personal data.',
    },
    {
      heading: 'Service providers we use',
      body:
        'We share only what each provider needs to do its job for us:\n' +
        '• Clerk: sign-in and account security. Receives your email address, and sends your email verification and password-reset codes.\n' +
        '• Supabase: hosts our database and file storage, which holds everything listed above.\n' +
        '• Paystack: processes mobile money payments. Receives your mobile money number, network, and the payment amount.\n' +
        '• Arkesel: sends rent reminder SMS messages. Receives your phone number, first name, rent amount, and room and property name.\n\n' +
        "Some of these providers store data outside Ghana, including in [COUNTRIES/REGIONS - CHECK EACH PROVIDER'S DATA REGION]. [LAWYER TO CONFIRM CROSS-BORDER TRANSFER SAFEGUARDS UNDER ACT 843.]",
    },
    {
      heading: 'How long we keep it',
      body: 'We keep your account data for as long as your account is active. Payment and withdrawal records are kept for [N] years after the transaction to meet financial record-keeping obligations. Ghana Card photos are kept for [PERIOD] after verification. When you delete your account in the app, we immediately remove your name, contact details, date of birth, occupation, photos, Ghana Card photo, and room requests, and hide any property listings. Your rent payment and withdrawal records are kept without your name or contact details, because the law requires us to keep financial records. Withdrawal records keep the mobile money number the money was sent to. [BUSINESS TO SET THESE PERIODS.]',
    },
    {
      heading: 'Your rights',
      body:
        "Under Ghana's Data Protection Act, 2012 (Act 843) you can ask us to:\n" +
        '• tell you what personal data we hold about you and give you a copy;\n' +
        '• correct data that is wrong (you can also edit your profile in the app);\n' +
        '• delete your data, or stop using it, where we have no legal reason to keep it;\n' +
        '• withdraw any consent you gave, such as for notifications.\n\n' +
        'To make a request, contact info@casarentpay.com. We will respond within [N] days. If you are not satisfied with our response, you can complain to the Data Protection Commission of Ghana.',
    },
    {
      heading: 'Security',
      body: "Your sign-in session is stored in your phone's secure storage. Our database only lets each user read and change the records that belong to them, and your Ghana Card photo is stored in private storage. No system is perfectly secure, but we will notify you and the Data Protection Commission if a breach puts your data at risk, as the law requires.",
    },
    {
      heading: 'Age limit',
      body: 'CasaRentPay is for people aged 18 and over. We do not knowingly collect data from anyone younger.',
    },
    {
      heading: 'Changes to this policy',
      body: 'If we change this policy we will update the date above and, for significant changes, tell you in the app before they take effect.',
    },
  ],
};

const TERMS_OF_SERVICE: LegalDoc = {
  title: 'Terms of Service',
  lastUpdated: LAST_UPDATED,
  sections: [
    {
      heading: 'About these terms',
      body: 'These terms are an agreement between you and [LEGAL ENTITY NAME] ("we", "us"), the operator of CasaRentPay. By creating an account or using the app, you agree to them. Our Privacy Policy explains how we handle your personal data.',
    },
    {
      heading: 'What CasaRentPay does',
      body: 'CasaRentPay lets landlords list properties and rooms, lets tenants request rooms and pay rent by mobile money, and lets landlords withdraw rent received through the app. We are a platform, not a party to the tenancy: the rental agreement is between the landlord and the tenant. [LAWYER TO CONFIRM - ESP. RENT ACT, 1963 (ACT 220) INTERACTION.]',
    },
    {
      heading: 'Your account',
      body: 'You must be at least 18 to use CasaRentPay. You agree to give accurate information, including your name, date of birth, and phone number, and to keep it up to date. You are responsible for activity on your account, so keep access to your phone and email secure.',
    },
    {
      heading: 'Landlords',
      body: 'If you list a property, you confirm that you own it or are authorised to let it, that your listing is accurate, and that you will use tenant information shared with you only to manage that tenancy, in line with data protection law.',
    },
    {
      heading: 'Payments and withdrawals',
      body:
        'Rent payments are processed by Paystack. A payment is complete only once it is confirmed by your mobile money provider and shown as paid in the app. Rent that landlords record manually (for example cash) is for record-keeping only and does not pass through CasaRentPay.\n\n' +
        'Landlords can request withdrawals of rent received through the app to a mobile money number. Withdrawals are currently processed manually within [N] business days. Fees: [DESCRIBE ANY FEES CHARGED TO TENANTS OR LANDLORDS, OR STATE THAT THERE ARE NONE.]\n\n' +
        'Refunds and payment disputes: [DESCRIBE THE PROCESS.]',
    },
    {
      heading: 'Acceptable use',
      body: "Do not use CasaRentPay to post false listings, impersonate anyone, upload someone else's identity documents, commit fraud, or interfere with the service. We may suspend or close accounts that do.",
    },
    {
      heading: 'Liability',
      body: '[LAWYER TO DRAFT: limitation of liability, availability of the service, and what we are and are not responsible for, e.g. disputes between landlords and tenants, or delays caused by mobile money networks.]',
    },
    {
      heading: 'Ending your account',
      body: 'You can delete your account at any time from Edit Profile in the app. Landlords first need to move out any tenants and withdraw any remaining balance. We may suspend or close your account if you break these terms. Records we must keep by law, such as payment history, are retained as described in the Privacy Policy.',
    },
    {
      heading: 'Changes and governing law',
      body: 'We may update these terms. For significant changes we will tell you in the app before they take effect. These terms are governed by the laws of the Republic of Ghana.',
    },
    {
      heading: 'Contact',
      body: '[LEGAL ENTITY NAME], [REGISTERED ADDRESS]. Email: info@casarentpay.com.',
    },
  ],
};

export const LEGAL_DOCS: Record<LegalDocKind, LegalDoc> = {
  privacy: PRIVACY_POLICY,
  terms: TERMS_OF_SERVICE,
};
