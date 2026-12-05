import type { PhotoKey, PreviewKey } from '../components/marketing/kit';

export interface ProductPageContent {
  eyebrow: string;
  title: string;
  intro: string;
  heroImg: PhotoKey;
  heroPreview: PreviewKey;
  problem: { title: string; body: string };
  features: { eyebrow?: string; title: string; body: string; bullets: string[]; img?: PhotoKey; preview?: PreviewKey }[];
  roles: { role: string; title: string; body: string; img: PhotoKey }[];
  faqs: { q: string; a: string }[];
  related: { label: string; to: string; body: string }[];
}

const ROLE_IMAGES = { hr: 'boardroom', manager: 'deskChat', employee: 'braidsLaptop' } as const;

const RELATED = {
  people: { label: 'Employee records', to: '/platform-overview', body: 'One profile for every person, with documents, history and role-based access.' },
  time: { label: 'Time & attendance', to: '/time-attendance', body: 'Clock-ins, timesheets, overtime and leave in the same place.' },
  payroll: { label: 'Payroll', to: '/payroll', body: 'Run pay from the hours, leave and allowances already in Blumebyte.' },
  perf: { label: 'Performance', to: '/performance-management', body: 'Goals, reviews and feedback that managers actually finish.' },
  comp: { label: 'Compensation', to: '/compensation', body: 'Pay grades and bands so every offer and raise has a reason.' },
  ats: { label: 'Applicant tracking', to: '/applicant-tracking', body: 'Post a role, collect applications and move candidates to an offer.' },
  onboarding: { label: 'Onboarding', to: '/onboarding', body: 'Checklists that get new hires productive in their first week.' },
  ex: { label: 'Employee experience', to: '/employee-experience', body: 'Surveys, announcements and recognition to keep people engaged.' },
  reports: { label: 'HR reporting', to: '/hr-data-reporting', body: 'Headcount, turnover and leave trends without building spreadsheets.' },
};

export const PRODUCT_PAGES: Record<string, ProductPageContent> = {
  payroll: {
    eyebrow: 'Payroll',
    title: 'Payroll that starts from accurate data.',
    intro: 'Most payroll mistakes come from re-typing hours, leave and allowances from other systems. Blumebyte keeps that information in one place, so payday starts with numbers you can trust.',
    heroImg: 'focused',
    heroPreview: 'payroll',
    problem: { title: 'Stop rebuilding payroll from spreadsheets every month.', body: 'When timesheets, leave and pay rates live in different files, someone has to stitch them together before every pay run. Blumebyte connects them, so HR and finance review one summary instead of chasing five sources.' },
    features: [
      { eyebrow: 'Pay runs', title: 'Review the whole pay run before anyone gets paid.', body: 'See gross pay, allowances, deductions and net pay for every employee on one screen. Spot unusual changes early and approve with confidence.', bullets: ['Salary, allowances and deductions per employee', 'Overtime and approved expenses pulled in automatically', 'Works in your local currency, including GH₵, ₦, KSh and R'], preview: 'payroll' },
      { eyebrow: 'Payslips', title: 'Employees get their payslips without asking HR.', body: 'When a pay run is approved, payslips appear in each employee’s self-service portal. People can open and download them any time, on any device.', bullets: ['Self-service payslip history', 'Download as PDF', 'Fewer “can you resend my payslip?” emails'], img: 'sofaSmile', preview: 'home' },
      { eyebrow: 'Tax & settings', title: 'Configure tax, pay grades and financial years once.', body: 'Set up tax bands, pay grades and your company’s financial year, and Blumebyte applies them consistently on every run.', bullets: ['Configurable tax rules', 'Pay grades linked to employee records', 'Financial year and reporting periods'], preview: 'comp' },
    ],
    roles: [
      { role: 'For HR & finance', title: 'Close payroll faster', body: 'Hours, leave and allowances arrive already approved, so you spend your time checking instead of collecting.', img: ROLE_IMAGES.hr },
      { role: 'For managers', title: 'Approve overtime in one click', body: 'Overtime and expense claims come to you with context, and flow straight into the next pay run once approved.', img: ROLE_IMAGES.manager },
      { role: 'For employees', title: 'See exactly how you were paid', body: 'Every payslip is in the employee portal, with a clear breakdown of earnings and deductions.', img: ROLE_IMAGES.employee },
    ],
    faqs: [
      { q: 'Does Blumebyte pay my employees directly?', a: 'Blumebyte prepares and approves your payroll and publishes payslips. You pay salaries through your bank as you do today, using the approved figures.' },
      { q: 'Which currencies are supported?', a: 'You can set your company currency to the Ghanaian cedi, Nigerian naira, Kenyan shilling, South African rand, US dollar and many others, or add a custom currency symbol.' },
      { q: 'Can I keep using my accountant?', a: 'Yes. Export payroll and reporting data as CSV or PDF and share it with your accountant or finance team.' },
    ],
    related: [RELATED.time, RELATED.comp, RELATED.reports],
  },

  'time-attendance': {
    eyebrow: 'Time & attendance',
    title: 'Know who’s working, without walking the floor.',
    intro: 'Employees clock in from their phone or computer, managers approve timesheets and overtime, and HR sees attendance across every team and site.',
    heroImg: 'construction',
    heroPreview: 'timesheet',
    problem: { title: 'Paper sign-in sheets don’t add up.', body: 'Handwritten registers get lost, totals get miscalculated and overtime disputes are hard to settle. Blumebyte records every clock-in with a time stamp, so everyone works from the same record.' },
    features: [
      { eyebrow: 'Clock in & out', title: 'One tap to start the day.', body: 'Employees clock in and out from the Blumebyte portal on any device. Breaks and working hours follow the schedule you set for each team.', bullets: ['Web and mobile clock-in', 'Configurable working hours per company', 'Late arrivals and early departures flagged'], preview: 'timesheet' },
      { eyebrow: 'Time off', title: 'Leave requests that don’t get lost in WhatsApp.', body: 'Employees request leave in a few taps and see their balance before they submit. Managers approve from a single queue, and the team calendar updates automatically.', bullets: ['Leave types and balances per employee', 'Manager approval with one click', 'Shared team calendar shows who’s away'], img: 'windowDesk', preview: 'timeOff' },
      { eyebrow: 'Overtime', title: 'Overtime that is approved before it is paid.', body: 'Overtime and expense claims go to the right approver with notes and attachments. Once approved, they are ready for payroll.', bullets: ['Overtime and expense claims', 'Manager and HR approval steps', 'Audit trail for every decision'], preview: 'payroll' },
    ],
    roles: [
      { role: 'For HR', title: 'Attendance across every site', body: 'See daily attendance, absences and leave across departments without collecting registers.', img: ROLE_IMAGES.hr },
      { role: 'For managers', title: 'Plan around who is in', body: 'Check the team calendar before approving leave, and handle overtime in the same queue.', img: ROLE_IMAGES.manager },
      { role: 'For employees', title: 'Your hours, always visible', body: 'See your own timesheet and leave balance, and request time off without filling in a form.', img: ROLE_IMAGES.employee },
    ],
    faqs: [
      { q: 'Do employees need to install an app?', a: 'No. Blumebyte runs in the browser on phones, tablets and computers, so employees can clock in from any device they already use.' },
      { q: 'Can different teams have different working hours?', a: 'Yes. Configure working hours and business days for your company, and Blumebyte uses them when calculating attendance and leave.' },
      { q: 'How are public holidays and weekends handled for leave?', a: 'Leave is calculated on business days, so weekends are not deducted from an employee’s balance.' },
    ],
    related: [RELATED.payroll, RELATED.reports, RELATED.ex],
  },

  'performance-management': {
    eyebrow: 'Performance management',
    title: 'Reviews people look forward to, not dread.',
    intro: 'Set clear goals, collect feedback through the year and run reviews that take minutes to complete. Managers get structure; employees get clarity on how they are doing.',
    heroImg: 'deskChat',
    heroPreview: 'review',
    problem: { title: 'Annual reviews written from memory don’t help anyone.', body: 'When feedback only happens once a year, reviews turn into guesswork. Blumebyte keeps goals, notes and feedback together, so every conversation is based on what actually happened.' },
    features: [
      { eyebrow: 'Goals', title: 'Goals everyone can see and update.', body: 'Employees and managers agree on goals, track progress over time and update them as priorities change.', bullets: ['Individual and team goals', 'Progress tracking', 'Linked to review cycles'], preview: 'review' },
      { eyebrow: 'Reviews', title: 'Review cycles that run themselves.', body: 'Launch a cycle, and Blumebyte reminds employees to complete self reviews and managers to complete theirs. HR can see completion at a glance.', bullets: ['Self and manager reviews', '360° feedback from peers', 'Completion tracking for HR'], img: 'twoColleagues', preview: 'review' },
      { eyebrow: 'Feedback & development', title: 'Feedback and training in the same place.', body: 'Give feedback when it is useful, record disciplinary notes privately, and assign training that helps people grow.', bullets: ['Continuous feedback', 'Training assignments and tracking', 'Private, access-controlled HR notes'], preview: 'pulse' },
    ],
    roles: [
      { role: 'For HR', title: 'Consistent reviews, company-wide', body: 'Run the same process across every department and see where reviews are stuck.', img: ROLE_IMAGES.hr },
      { role: 'For managers', title: 'Everything you need for the conversation', body: 'Goals, past feedback and the employee’s self review, all on one page.', img: ROLE_IMAGES.manager },
      { role: 'For employees', title: 'Know where you stand', body: 'See your goals, your feedback and what you need to work on next.', img: ROLE_IMAGES.employee },
    ],
    faqs: [
      { q: 'Can we use our own review questions?', a: 'Yes. Create review templates and surveys with your own questions and rating scales.' },
      { q: 'Who can see review results?', a: 'Access follows each person’s role. Employees see their own reviews, managers see their team, and HR administrators see the company.' },
      { q: 'Do you support 360° feedback?', a: 'Yes. Request feedback from peers and collaborators as part of a review cycle.' },
    ],
    related: [RELATED.comp, RELATED.ex, RELATED.reports],
  },

  compensation: {
    eyebrow: 'Compensation',
    title: 'Pay decisions you can explain.',
    intro: 'Define pay grades and bands, keep salary history with every employee record and plan raises with the full picture in front of you.',
    heroImg: 'thinking',
    heroPreview: 'comp',
    problem: { title: '“Why does she earn more than me?” deserves a clear answer.', body: 'Without structure, pay drifts. Blumebyte gives every role a range and every change a record, so you can make fair decisions and defend them.' },
    features: [
      { eyebrow: 'Pay grades', title: 'Ranges for every role.', body: 'Create pay grades and bands for each job family and see where each employee sits within their range.', bullets: ['Pay grades and bands', 'Position within range', 'Linked to employee records'], preview: 'comp' },
      { eyebrow: 'Salary history', title: 'Every change, recorded.', body: 'Salary changes, allowances and benefits are kept with the employee’s profile, with who changed what and when.', bullets: ['Complete salary history', 'Benefits and allowances', 'Audit log of changes'], img: 'focused', preview: 'people' },
      { eyebrow: 'Planning', title: 'Plan raises with performance in view.', body: 'Review compensation next to performance results, so raises reward the right people and stay inside budget.', bullets: ['Compensation next to review results', 'Department-level view', 'Export for finance approval'], preview: 'report' },
    ],
    roles: [
      { role: 'For HR', title: 'A pay structure that holds up', body: 'Keep pay consistent across teams and locations, with ranges everyone works from.', img: ROLE_IMAGES.hr },
      { role: 'For managers', title: 'Make the case for your team', body: 'See where your people sit in their range before recommending a raise.', img: ROLE_IMAGES.manager },
      { role: 'For employees', title: 'Transparent total pay', body: 'See salary, allowances and benefits together in the employee portal.', img: ROLE_IMAGES.employee },
    ],
    faqs: [
      { q: 'Is salary information private?', a: 'Yes. Compensation is only visible to people with the right role, and every change is recorded in the audit log.' },
      { q: 'Can I manage benefits too?', a: 'Yes. Record benefits and allowances per employee alongside their salary.' },
    ],
    related: [RELATED.payroll, RELATED.perf, RELATED.reports],
  },

  'applicant-tracking': {
    eyebrow: 'Applicant tracking',
    title: 'Hire good people before someone else does.',
    intro: 'Post a job to the Blumebyte job board, collect applications in one inbox and move candidates from interview to offer with your whole hiring team in the loop.',
    heroImg: 'handshake',
    heroPreview: 'hiring',
    problem: { title: 'CVs in email threads mean lost candidates.', body: 'When applications arrive in personal inboxes, strong candidates wait too long and nobody knows who replied. Blumebyte gives every role a pipeline that the whole hiring team can see.' },
    features: [
      { eyebrow: 'Job board', title: 'Publish a role in minutes.', body: 'Write a job post, choose whether it is internal or public, and it appears on the Blumebyte job board with a simple application form.', bullets: ['Public or internal-only postings', 'Application form with CV and contact details', 'Notification emails to the hiring team'], preview: 'hiring' },
      { eyebrow: 'Pipeline', title: 'See every candidate at a glance.', body: 'Move applicants from applied to interviewing to offered. Everyone on the hiring team sees the same status.', bullets: ['Stage-by-stage pipeline', 'Notes and status per candidate', 'Hiring approvals before roles go live'], img: 'roundTable', preview: 'hiring' },
      { eyebrow: 'Offer to onboarding', title: 'From “yes” to day one without re-typing.', body: 'When a candidate accepts, start their onboarding checklist straight away using the details you already have.', bullets: ['Onboarding starts from the hire', 'Employee record created once', 'Checklists for documents and equipment'], preview: 'onboarding' },
    ],
    roles: [
      { role: 'For HR', title: 'One inbox for every role', body: 'Track open roles and applications across the company without chasing hiring managers.', img: ROLE_IMAGES.hr },
      { role: 'For hiring managers', title: 'Decide faster', body: 'Review candidates and leave feedback in the same place, so good people don’t wait.', img: ROLE_IMAGES.manager },
      { role: 'For candidates', title: 'A simple way to apply', body: 'Clear job details and a short application form that works on any phone.', img: 'portraitSmile' },
    ],
    faqs: [
      { q: 'Where do public job posts appear?', a: 'Public postings appear on the Blumebyte job board at /hirings, where candidates can search by role, location and job type and apply directly.' },
      { q: 'Can I keep a role internal?', a: 'Yes. Mark a posting as internal and it will only be visible to your own employees.' },
      { q: 'Who gets notified about new applications?', a: 'You choose. Add one or more notification email addresses to each job post.' },
    ],
    related: [RELATED.onboarding, RELATED.people, RELATED.reports],
  },

  onboarding: {
    eyebrow: 'Onboarding',
    title: 'A first week that makes people glad they joined.',
    intro: 'Give every new hire a clear checklist, collect their documents before day one and make sure equipment, accounts and introductions are ready when they arrive.',
    heroImg: 'teamStanding',
    heroPreview: 'onboarding',
    problem: { title: 'First impressions shouldn’t depend on who remembers what.', body: 'New hires notice when their laptop isn’t ready or nobody knows they’re starting. Blumebyte turns onboarding into a shared checklist, so nothing depends on memory.' },
    features: [
      { eyebrow: 'Checklists', title: 'The same great start, every time.', body: 'Use onboarding templates for each role or department, assign tasks to HR, IT and managers, and track progress until it’s done.', bullets: ['Reusable onboarding templates', 'Tasks assigned to the right people', 'Progress tracking for every new hire'], preview: 'onboarding' },
      { eyebrow: 'Paperwork', title: 'Documents collected before day one.', body: 'New hires upload their ID, bank details and signed documents into their own profile, so HR isn’t chasing paper on the first morning.', bullets: ['Employee document uploads', 'Profile details completed by the employee', 'Change requests approved by HR'], img: 'braidsLaptop', preview: 'people' },
      { eyebrow: 'Offboarding', title: 'Leaving well matters too.', body: 'Offboarding checklists make sure equipment is returned, access is removed and final pay is handled correctly.', bullets: ['Offboarding templates', 'Asset return tracking', 'Clean handover records'], preview: 'onboarding' },
    ],
    roles: [
      { role: 'For HR', title: 'Nothing slips through', body: 'See every onboarding in progress and what is still outstanding.', img: ROLE_IMAGES.hr },
      { role: 'For managers', title: 'Ready on day one', body: 'Know exactly what you need to prepare before your new teammate arrives.', img: ROLE_IMAGES.manager },
      { role: 'For new hires', title: 'Know what to expect', body: 'A clear list of what happens in your first days, and who to ask.', img: 'portraitSmile' },
    ],
    faqs: [
      { q: 'Can onboarding start before the employee’s first day?', a: 'Yes. Invite the new hire to Blumebyte early so they can complete their profile and upload documents before they start.' },
      { q: 'Can I track company equipment?', a: 'Yes. Record assets such as laptops and phones, assign them to employees and track their return when someone leaves.' },
    ],
    related: [RELATED.ats, RELATED.people, RELATED.ex],
  },

  'employee-experience': {
    eyebrow: 'Employee experience',
    title: 'Hear from your people before they hand in notice.',
    intro: 'Run short surveys, share announcements, recognise good work and give employees a self-service portal that answers their everyday questions.',
    heroImg: 'outdoorTrio',
    heroPreview: 'pulse',
    problem: { title: 'Engagement problems are quiet until they aren’t.', body: 'By the time someone resigns, the warning signs were usually there. Regular check-ins and simple feedback channels help you spot issues while you can still fix them.' },
    features: [
      { eyebrow: 'Surveys', title: 'Pulse surveys in a few minutes.', body: 'Build a survey, send it to everyone or a single team, and see results as they come in.', bullets: ['Custom survey builder', 'Anonymous responses when you need them', 'Engagement analytics by team'], preview: 'pulse' },
      { eyebrow: 'Communication', title: 'Announcements people actually see.', body: 'Share news, policy updates and events with the whole company or a single department. Employees see them as soon as they log in.', bullets: ['Company and department announcements', 'In-app messages and notifications', 'Meeting scheduling'], img: 'lounge', preview: 'home' },
      { eyebrow: 'Self-service', title: 'Answers without waiting for HR.', body: 'Employees check leave balances, download payslips, update their details and request changes from the employee portal.', bullets: ['Personal profile and documents', 'Leave, payslips and training', 'Profile change requests'], preview: 'home' },
    ],
    roles: [
      { role: 'For HR', title: 'Know how people really feel', body: 'Track engagement over time and see which teams need attention.', img: ROLE_IMAGES.hr },
      { role: 'For managers', title: 'Keep your team informed', body: 'Share updates, schedule meetings and recognise good work in one place.', img: ROLE_IMAGES.manager },
      { role: 'For employees', title: 'Have a say', body: 'Share feedback safely and find the information you need yourself.', img: ROLE_IMAGES.employee },
    ],
    faqs: [
      { q: 'Are survey responses anonymous?', a: 'You decide per survey. Anonymous surveys don’t show who gave which answer.' },
      { q: 'Can employees message HR inside Blumebyte?', a: 'Yes. Employees can message HR and their managers, and receive notifications for announcements and approvals.' },
    ],
    related: [RELATED.perf, RELATED.onboarding, RELATED.reports],
  },

  'hr-data-reporting': {
    eyebrow: 'HR data & reporting',
    title: 'Answers about your people, in seconds.',
    intro: 'Headcount, turnover, leave, attendance and hiring reports are built from the data you already keep in Blumebyte. No spreadsheets to merge, no formulas to fix.',
    heroImg: 'meetingLaptops',
    heroPreview: 'report',
    problem: { title: 'Leadership asks. You shouldn’t need a week to answer.', body: 'How many people did we hire this quarter? Which team takes the most sick leave? With Blumebyte, the answer is a report, not a project.' },
    features: [
      { eyebrow: 'Standard reports', title: 'The reports you need, ready to use.', body: 'Headcount, turnover, leave, attendance and recruitment reports are built in and update as your data changes.', bullets: ['Headcount and turnover', 'Leave and attendance trends', 'Hiring and onboarding progress'], preview: 'report' },
      { eyebrow: 'Custom reports', title: 'Filter by the questions you’re asked.', body: 'Slice reports by department, location, employment type or date range, then export to share with leadership.', bullets: ['Filters by department, location and date', 'Export to CSV and PDF', 'Charts for presentations'], img: 'whiteTable', preview: 'report' },
      { eyebrow: 'Trust & security', title: 'Sensitive data, properly protected.', body: 'Role-based access means people only see what they should, two-factor sign-in protects accounts, and audit logs record every important change.', bullets: ['Role-based access for HR, managers and employees', 'Two-factor authentication', 'Audit logs and data backups'], preview: 'people' },
    ],
    roles: [
      { role: 'For HR', title: 'Reports without the busywork', body: 'Spend your time on what the numbers mean, not on building them.', img: ROLE_IMAGES.hr },
      { role: 'For leadership', title: 'A clear view of the workforce', body: 'Understand growth, retention and costs across the business.', img: 'boardroom' },
      { role: 'For managers', title: 'Team insights', body: 'See attendance, leave and review completion for your own team.', img: ROLE_IMAGES.manager },
    ],
    faqs: [
      { q: 'Can I export my data?', a: 'Yes. Reports and employee data can be exported as CSV or PDF at any time. Your data is always yours.' },
      { q: 'Who can see reports?', a: 'Reports respect role-based permissions. Managers see their own teams; HR administrators see the whole company.' },
    ],
    related: [RELATED.people, RELATED.time, RELATED.perf],
  },
};
