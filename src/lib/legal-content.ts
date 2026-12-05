import type { LegalDocument } from '../components/marketing/LegalPage';

const UPDATED = '5 December 2026';

export const PRIVACY_POLICY: LegalDocument = {
  title: 'Privacy Policy',
  summary: 'How Blumebyte collects, uses, shares and protects personal data, and the choices and rights you have. Written to be read, not skimmed past.',
  updated: UPDATED,
  sections: [
    {
      id: 'who-we-are',
      title: 'Who we are and what this policy covers',
      blocks: [
        'Blumebyte ("Blumebyte", "we", "us") provides Blumebyte HR, an online HR platform for managing employee records, leave, attendance, payroll, hiring, performance and related work, together with the website at hr.blumebyte.com and our public job board.',
        'This policy explains how we handle personal data when you visit our website, create or use an account, apply for a job through our job board, or contact us. It applies wherever you are in the world.',
        'If you have a question about this policy or want to use any of your rights, email privacy@blumebyte.com.',
      ],
    },
    {
      id: 'roles',
      title: 'Our role: controller and processor',
      blocks: [
        'The organisations that use Blumebyte (our "customers") decide what employee information they put into the platform and why. For that information, the customer is the data controller and Blumebyte acts as a data processor (sometimes called a "data operator" or "service provider"). We only process it to provide the service, on the customer’s instructions and under our [Terms of Service](/terms-conditions).',
        'If you are an employee of one of our customers and want to see, correct or delete your HR records, please contact your employer first. We will help them respond.',
        'Blumebyte is the data controller for: information about the people who sign up for and manage customer accounts, website visitors, job seekers who use our public job board, and anyone who contacts us.',
      ],
    },
    {
      id: 'data-we-collect',
      title: 'Information we collect',
      blocks: [
        'Information you give us:',
        '- Account details: name, work email address, phone number, company name, company size and industry, job title and password (stored only as a secure hash by our authentication provider).',
        '- Billing details: plan, number of licences and payment records. Card and mobile-money details are entered on Paystack’s secure pages and are not stored by Blumebyte.',
        '- HR data that customers choose to add, such as employee profiles, contracts, leave and attendance records, pay information, performance reviews, training records and documents.',
        '- Job applications: when you apply to a job through an application form on our job board, the details you submit (for example your name, contact details, CV and answers) are shared with the employer who posted the role.',
        '- Messages to our support team and replies to surveys.',
        'Information collected automatically:',
        '- Technical data such as IP address, browser type, device type and pages visited, used to keep the service secure and working.',
        '- Security records such as sign-in times and audit logs of changes made inside an account.',
        '- Analytics data about how the public website is used, collected with Google Analytics. See section 9.',
        'Information from others:',
        '- If you choose to sign in with Google, Google shares your name, email address and profile picture with us.',
        '- Your employer may add or update information about you as part of normal HR work.',
      ],
    },
    {
      id: 'how-we-use',
      title: 'How we use information and our legal bases',
      blocks: [
        'We use personal data only where we have a lawful reason to do so:',
        '- To provide the service you or your employer signed up for, including accounts, sign-in, notifications and support (performance of a contract).',
        '- To take payments, prevent fraud and keep financial records (contract and legal obligation).',
        '- To keep the platform secure, investigate misuse and maintain audit logs (legitimate interests and legal obligation).',
        '- To improve the website and product using aggregated analytics (legitimate interests or consent, where your local law requires consent).',
        '- To send service and security messages. We send marketing emails only where the law allows it, and every marketing email has an unsubscribe link (consent or legitimate interests).',
        '- To comply with law, respond to lawful requests from authorities and enforce our terms (legal obligation and legitimate interests).',
        'We do not sell personal data, and we do not use customer HR data to build advertising profiles.',
      ],
    },
    {
      id: 'ai',
      title: 'AI features',
      blocks: [
        'Blumebyte includes an optional HR assistant. When someone uses it, their question and recent conversation are sent to an AI provider to generate an answer.',
        '- By default the assistant uses Google’s Gemini service through Blumebyte’s account.',
        '- A customer’s administrator may instead connect the company’s own Anthropic (Claude) or OpenAI (ChatGPT) account. In that case the conversation is processed under that customer’s agreement with the provider. The API key is stored encrypted and is never shown back in the browser.',
        'We do not use conversations with the assistant, or any customer data, to train AI models. Please avoid sharing sensitive personal data with the assistant unless your organisation has approved it. AI answers can be wrong, so check important details with your HR team.',
      ],
    },
    {
      id: 'sharing',
      title: 'Who we share information with',
      blocks: [
        'We share personal data only as needed to run the service, with providers who are bound by contract to protect it:',
        '- Supabase: database, file storage and authentication.',
        '- Vercel: website hosting and delivery.',
        '- Paystack: payment processing.',
        '- Resend: sending transactional emails such as invitations, approvals and alerts.',
        '- Google: optional Google sign-in, website analytics, and the default AI assistant.',
        '- Anthropic or OpenAI: only when a customer connects its own account for the AI assistant.',
        'We may also share information with professional advisers, with authorities when the law requires it, or with a buyer or successor if Blumebyte is involved in a merger or acquisition, in which case this policy will continue to protect your data.',
        'On our job board, roles posted by Blumebyte customers that use an application form send your application to that employer. Some listings are shared by Blumebyte from public sources and ask you to apply by email. For those, we ask for your name, email address and (optionally) phone number and town before showing the employer’s email. Blumebyte keeps these details to send you job alerts, career tips and offers from Blumebyte and its partners, which you agree to on the form. You can unsubscribe at any time from any message, or by contacting us. You then send your application directly to the employer, and their privacy policy applies to it.',
      ],
    },
    {
      id: 'transfers',
      title: 'International transfers',
      blocks: [
        'Blumebyte serves customers around the world, and our providers operate data centres in several countries. This means personal data may be processed outside the country where it was collected.',
        'When we transfer personal data internationally, we use appropriate safeguards required by the applicable law, such as standard contractual clauses, and we choose providers that apply strong security controls.',
      ],
    },
    {
      id: 'retention',
      title: 'How long we keep information',
      blocks: [
        '- Account and HR data: for as long as the customer’s subscription is active. After an account is closed, the customer has 30 days to export its data, after which we delete it from our active systems.',
        '- If a subscription lapses for non-payment, employee accounts may be deactivated after a 7-day grace period, and the data is kept for 30 days in case the account is reactivated.',
        '- Billing and tax records: for as long as tax and accounting laws require.',
        '- Security and audit logs: for as long as needed to protect the service and meet legal duties.',
        '- Job applications submitted through a form: kept by the employer that posted the job, under its own retention rules. Expired job listings are removed from the public job board.',
        '- Details given to see an employer’s email on a shared job: kept until you unsubscribe or ask us to delete them, and in any case no longer than 24 months after your last request.',
        'When data is no longer needed we delete or anonymise it. Copies in routine backups are overwritten on their normal cycle.',
      ],
    },
    {
      id: 'cookies',
      title: 'Cookies and similar technologies',
      blocks: [
        'We use a small number of cookies and browser storage items:',
        '- Essential: keeping you signed in and protecting your session. The service does not work without these.',
        '- Preferences: remembering choices such as language and light or dark theme.',
        '- Analytics: Google Analytics, with IP addresses anonymised, to understand which pages are useful. These are only set if you allow them.',
        'When you first visit we ask whether you allow analytics cookies. Refusing is as easy as accepting, and the site works the same either way. We ask again after 12 months, and you can change your choice at any time with the Cookie settings link at the bottom of every page. Withdrawing consent stops analytics and removes its cookies.',
        'We do not use advertising cookies.',
      ],
    },
    {
      id: 'security',
      title: 'How we protect information',
      blocks: [
        'We use technical and organisational measures appropriate to the risk, including encryption in transit, encryption at rest by our infrastructure providers, role-based access, optional two-factor authentication, audit logs and separation of each customer’s data. Our [Security page](/security-policy) describes these in more detail.',
        'No system is perfectly secure. If a personal data breach affects you, we will tell the affected customers and, where the law requires, the relevant authorities and individuals, without undue delay.',
      ],
    },
    {
      id: 'rights',
      title: 'Your rights',
      blocks: [
        'Depending on where you live, you may have the right to:',
        '- Know what personal data we hold about you and get a copy of it.',
        '- Correct data that is wrong or incomplete.',
        '- Ask us to delete your data.',
        '- Object to, or ask us to restrict, certain processing.',
        '- Receive your data in a portable format.',
        '- Withdraw consent at any time, where we rely on consent.',
        '- Opt out of the sale or sharing of personal data. Blumebyte does not sell personal data.',
        '- Not be subject to decisions based solely on automated processing that significantly affect you. Blumebyte does not make such decisions.',
        'To use these rights, email privacy@blumebyte.com. We may need to confirm your identity first. We reply within one month, or sooner where your local law sets a shorter time. If your request is about HR records held by your employer, we will pass it to them and help them respond.',
        'You also have the right to complain to a data protection authority. In Ghana this is the Data Protection Commission. Elsewhere it is the authority in the country where you live or work.',
      ],
    },
    {
      id: 'laws',
      title: 'Data protection laws we follow',
      blocks: [
        'Blumebyte is used by organisations around the world. We build and run the service in line with the principles of the major data protection laws, including:',
        '- Ghana’s Data Protection Act, 2012 (Act 843), overseen by the Data Protection Commission.',
        '- The EU General Data Protection Regulation (GDPR) and the UK GDPR.',
        '- Nigeria’s Data Protection Act, 2023.',
        '- Kenya’s Data Protection Act, 2019.',
        '- South Africa’s Protection of Personal Information Act (POPIA).',
        '- The California Consumer Privacy Act as amended by the CPRA, and similar US state laws.',
        'In practice this means we collect only what is needed, use it for clear purposes, keep it secure, keep it only as long as necessary, and respect the rights of the people it relates to. Where a local law gives you stronger rights than this policy describes, we follow that law.',
      ],
    },
    {
      id: 'children',
      title: 'Children',
      blocks: [
        'Blumebyte is a workplace tool and is not directed at children under 16. We do not knowingly collect personal data from children. If you believe a child has given us personal data, contact privacy@blumebyte.com and we will delete it.',
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [
        'We may update this policy as the service or the law changes. We will change the "Last updated" date above, and for significant changes we will tell account administrators by email or in the app before the change takes effect.',
      ],
    },
    {
      id: 'contact',
      title: 'Contact us',
      blocks: [
        '- Privacy questions and requests: privacy@blumebyte.com',
        '- Security issues: security@blumebyte.com',
        '- General support: support@blumebyte.com',
      ],
    },
  ],
};

export const TERMS_OF_SERVICE: LegalDocument = {
  title: 'Terms of Service',
  summary: 'The agreement between Blumebyte and the organisations and people who use Blumebyte HR and the Blumebyte job board.',
  updated: UPDATED,
  sections: [
    {
      id: 'agreement',
      title: 'The agreement',
      blocks: [
        'These Terms of Service ("Terms") govern your use of Blumebyte HR, the website at hr.blumebyte.com and the Blumebyte job board (together, the "Service"), provided by Blumebyte ("we", "us").',
        'If you create an account for an organisation, you confirm that you are authorised to accept these Terms on its behalf, and "you" means that organisation (the "Customer"). People invited by a Customer, such as managers and employees ("Users"), use the Service under the Customer’s account.',
        'Our [Privacy Policy](/privacy-policy) explains how we handle personal data and forms part of these Terms.',
      ],
    },
    {
      id: 'accounts',
      title: 'Accounts and access',
      blocks: [
        '- You must give accurate information when you register and keep it up to date.',
        '- You are responsible for keeping sign-in details confidential and for activity under your account. We recommend turning on two-factor authentication.',
        '- Customers decide who has access and which role each User has, and should remove access when someone leaves.',
        '- Tell us straight away at security@blumebyte.com if you suspect unauthorised access.',
      ],
    },
    {
      id: 'plans',
      title: 'Plans, licences and payment',
      blocks: [
        '- Blumebyte is priced per employee. You need a licence for each employee you add. When you reach your licence limit you can buy more before adding further employees.',
        '- Prices are shown on our [pricing page](/pricing) and at checkout. Subscriptions renew automatically for the same period unless cancelled before renewal.',
        '- Payments are processed by Paystack. By paying, you authorise us to charge your chosen payment method for the fees due and agree to Paystack’s terms.',
        '- Fees exclude taxes unless stated. You are responsible for any taxes that apply to your purchase.',
        '- If a payment fails, we will ask you to update your payment details. You have a 7-day grace period, after which employee accounts may be deactivated until payment is made. Data is kept for 30 days after deactivation.',
        '- Refunds are handled case by case. We generally do not refund partial periods or unused licences. Contact support@blumebyte.com to ask. This does not affect any refund rights you have under consumer law.',
        '- We will give at least 30 days’ notice of price changes, which apply from your next renewal.',
      ],
    },
    {
      id: 'customer-data',
      title: 'Your data',
      blocks: [
        'You own the data you and your Users put into the Service ("Customer Data"). You give us permission to host, process and display it only as needed to provide and support the Service.',
        'You are responsible for having a lawful basis to collect and use your employees’ data, for giving them any required notices, and for the accuracy of what you enter.',
        'For Customer Data that is personal data, we act as your processor. We will: process it only on your documented instructions; keep it confidential; protect it with appropriate security; use only sub-processors bound by equivalent obligations (listed in our Privacy Policy); help you respond to requests from individuals and authorities; notify you without undue delay of a personal data breach; and delete or return it when the agreement ends. If you need a signed data processing agreement, contact privacy@blumebyte.com.',
        'You can export your data at any time while your account is active, and for 30 days after it ends.',
      ],
    },
    {
      id: 'acceptable-use',
      title: 'Acceptable use',
      blocks: [
        'You must not, and must not allow others to:',
        '- Break any law, or use the Service to discriminate against, harass or harm anyone.',
        '- Upload malware, or try to gain unauthorised access to the Service, other accounts or our systems.',
        '- Test, scan or probe the Service for vulnerabilities, except through our responsible disclosure process on the [Security page](/security-policy).',
        '- Overload or disrupt the Service, or scrape it with automated tools.',
        '- Copy, resell or reverse engineer the Service, except where the law allows.',
        '- Post fake, misleading or fraudulent job listings, or ask job seekers to pay to apply.',
        'We may suspend access that puts the Service, other customers or the public at risk, and will tell you why unless the law prevents us.',
      ],
    },
    {
      id: 'job-board',
      title: 'Job board',
      blocks: [
        '- Customers who post jobs are responsible for the listing, for complying with employment and anti-discrimination law, and for how they handle applications.',
        '- Some listings are shared by Blumebyte from employers’ public announcements so that more job seekers see them. For these, you fill in a short form on Blumebyte and we show you the employer’s application email; you then apply to the employer directly. We check listings before publishing but cannot guarantee that every detail is accurate or that a role is still open.',
        '- Listings are removed from the job board when their application deadline passes.',
        '- Blumebyte is not the employer, is not a party to any hiring decision, and never charges job seekers to apply. Report suspicious listings to support@blumebyte.com.',
      ],
    },
    {
      id: 'ai',
      title: 'AI features',
      blocks: [
        'The HR assistant generates answers automatically. Answers may be incomplete or wrong and are not legal, financial or professional advice. Check important information with your HR team.',
        'If you connect your own Anthropic or OpenAI account, your use of that provider is also governed by your agreement with it, and you are responsible for its charges.',
      ],
    },
    {
      id: 'third-parties',
      title: 'Third-party services',
      blocks: [
        'The Service works with third-party services such as Google sign-in, Paystack and AI providers. We are not responsible for third-party services, and your use of them is subject to their own terms.',
      ],
    },
    {
      id: 'ip',
      title: 'Our intellectual property',
      blocks: [
        'We own the Service, including its software, design and content, apart from Customer Data. We give you a limited, non-exclusive, non-transferable right to use the Service during your subscription in line with these Terms.',
        'If you send us feedback or suggestions, we may use them without any obligation to you.',
      ],
    },
    {
      id: 'availability',
      title: 'Availability and changes to the Service',
      blocks: [
        'We work to keep the Service available and secure, but it may sometimes be unavailable for maintenance, updates or reasons outside our control. We may improve or change features over time. If we remove a significant feature you rely on, we will tell you in advance where reasonably possible.',
      ],
    },
    {
      id: 'warranties',
      title: 'Disclaimers',
      blocks: [
        'To the extent the law allows, the Service is provided "as is" and "as available". We do not promise that it will be uninterrupted or error-free, or that it will meet every requirement you have. Payroll, tax and compliance calculations should be reviewed by you before you rely on them.',
      ],
    },
    {
      id: 'liability',
      title: 'Limitation of liability',
      blocks: [
        'To the extent the law allows:',
        '- Neither party is liable for indirect or consequential losses, such as loss of profits, revenue or goodwill.',
        '- Each party’s total liability arising from these Terms is limited to the fees the Customer paid to Blumebyte in the 12 months before the event giving rise to the claim.',
        'These limits do not apply to liability that cannot be limited by law, such as liability for fraud, or for death or personal injury caused by negligence.',
      ],
    },
    {
      id: 'indemnity',
      title: 'Indemnity',
      blocks: [
        'You will defend and compensate Blumebyte against third-party claims arising from your Customer Data, your job listings, or your breach of these Terms or of the law.',
      ],
    },
    {
      id: 'termination',
      title: 'Ending the agreement',
      blocks: [
        '- You can cancel at any time. Your subscription stays active until the end of the period you have paid for.',
        '- We may end or suspend the agreement if you seriously breach these Terms and do not fix the breach within 14 days of notice, or straight away where the breach puts others at risk or the law requires it.',
        '- When the agreement ends, access stops, you have 30 days to export your data, and we then delete it from our active systems. Any unpaid fees remain due.',
      ],
    },
    {
      id: 'changes',
      title: 'Changes to these Terms',
      blocks: [
        'We may update these Terms. For material changes we will give at least 30 days’ notice by email or in the app. If you continue using the Service after changes take effect, the new Terms apply. If you do not agree, you can cancel before they take effect.',
      ],
    },
    {
      id: 'law',
      title: 'Governing law and disputes',
      blocks: [
        'These Terms are governed by the laws of the country in which Blumebyte is registered. Before starting formal proceedings, both parties will try in good faith to resolve any dispute by contacting each other.',
        'Nothing in these Terms removes rights you have under mandatory consumer, employment or data protection laws in your own country.',
      ],
    },
    {
      id: 'contact',
      title: 'Contact',
      blocks: [
        '- Questions about these Terms: legal@blumebyte.com',
        '- Billing and support: support@blumebyte.com',
      ],
    },
  ],
};

export const SECURITY_POLICY: LegalDocument = {
  title: 'Security',
  summary: 'How we protect Blumebyte and the information our customers trust us with, and how to report a security issue.',
  updated: UPDATED,
  sections: [
    {
      id: 'approach',
      title: 'Our approach',
      blocks: [
        'HR data is some of the most sensitive information an organisation holds. We design Blumebyte so that each customer’s data is separated, access is limited to the people who need it, and important actions are recorded.',
        'Our security practices follow recognised frameworks, such as the OWASP guidance for web applications, and the security requirements of the data protection laws listed in our [Privacy Policy](/privacy-policy).',
      ],
    },
    {
      id: 'infrastructure',
      title: 'Infrastructure',
      blocks: [
        '- The application database, file storage and authentication run on Supabase, and the website is served by Vercel. Both providers operate secure, professionally managed data centres.',
        '- All connections to Blumebyte use HTTPS with modern TLS encryption.',
        '- Data is encrypted at rest by our infrastructure providers.',
        '- Payments are handled by Paystack. Card and mobile-money details never pass through or rest on Blumebyte’s servers.',
      ],
    },
    {
      id: 'separation',
      title: 'Customer data separation',
      blocks: [
        'Every record belongs to a single company. Server-side checks make sure people can only read and change data for the company they belong to, and only within their role’s permissions.',
      ],
    },
    {
      id: 'access',
      title: 'Accounts and access control',
      blocks: [
        '- Role-based access: Super Admin, Admin, Manager and Employee roles see only what their role allows.',
        '- Passwords are stored only as secure hashes by our authentication provider. We never see or store them in plain text.',
        '- Optional two-factor authentication using an authenticator app.',
        '- Optional Google sign-in.',
        '- Sessions expire, and administrators can deactivate accounts immediately when someone leaves.',
        '- API keys that customers add for AI plugins are encrypted before they are stored and are never shown again.',
      ],
    },
    {
      id: 'monitoring',
      title: 'Logging and monitoring',
      blocks: [
        'Blumebyte keeps audit logs of significant actions, such as changes to employee records, approvals and settings, so administrators can see who did what and when. We monitor the service for errors.',
      ],
    },
    {
      id: 'development',
      title: 'Secure development',
      blocks: [
        '- Code is kept in version control, and changes are tested before release.',
        '- Secrets are kept in managed environment settings, not in source code.',
        '- Third-party libraries are kept up to date.',
        '- Input is validated on the server, and requests are checked for a valid session and the right permissions.',
      ],
    },
    {
      id: 'people',
      title: 'People and access to production',
      blocks: [
        'Only a small number of authorised staff can access production systems, and only when needed to run, support or secure the service. Staff are bound by confidentiality obligations. Support staff access customer accounts only to resolve an issue the customer has raised, or where needed to protect the service.',
      ],
    },
    {
      id: 'continuity',
      title: 'Data export and continuity',
      blocks: [
        'Administrators can export their company’s data from Blumebyte at any time. Our infrastructure providers run the database on managed, redundant systems designed to protect against hardware failure.',
      ],
    },
    {
      id: 'incidents',
      title: 'Incident response',
      blocks: [
        'If we discover a security incident, we act to contain it, investigate the cause and fix it. If customer personal data is affected, we notify the affected customers without undue delay with the information they need to meet their own legal duties, and notify authorities and individuals where the law requires.',
      ],
    },
    {
      id: 'your-part',
      title: 'What you can do',
      blocks: [
        '- Turn on two-factor authentication, especially for administrators.',
        '- Give each person the lowest role they need, and remove access promptly when someone leaves.',
        '- Use strong, unique passwords and never share accounts.',
        '- Be careful with links in emails. Blumebyte will never ask for your password by email.',
      ],
    },
    {
      id: 'report',
      title: 'Reporting a vulnerability',
      blocks: [
        'If you believe you have found a security vulnerability, email security@blumebyte.com with a description and the steps to reproduce it. Please do not access or change other people’s data, disrupt the service, or share details publicly until we have fixed the issue. We will acknowledge your report, keep you updated, and credit you if you wish.',
      ],
    },
  ],
};
