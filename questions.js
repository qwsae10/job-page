// The setup interview. Order matters: the first group is enough to start a search.
export const GROUPS = [
  { title: 'The work', items: [
    { id: 'careers', label: 'What kinds of work or careers are you looking for?', hint: 'More than one is fine. Say it however you would to a friend.', rows: 3, needed: true },
    { id: 'titles', label: 'Any job titles you already have in mind?', hint: 'Leave blank if you want ideas.', rows: 2 },
    { id: 'background', label: 'What have you done so far?', hint: 'Last job or two, school, certificates. Rough is fine, your resume has the details.', rows: 3 },
    { id: 'liked', label: 'What did you like doing at work, and what do you never want to do again?', rows: 3 },
    { id: 'reach', label: 'How big a step should these jobs be?', pick: ['About my level', 'A step up', 'A new field', 'A mix'] },
  ] },
  { title: 'Place and hours', items: [
    { id: 'where', label: 'Where should the jobs be?', hint: 'A city or part of town. Please leave out your street address.', rows: 2, needed: true },
    { id: 'commute', label: 'Longest trip each way, and how you get there', hint: 'For example: 30 minutes by car.', rows: 1 },
    { id: 'place', label: 'Where do you want to work?', pick: ['On-site', 'Hybrid', 'Remote'], many: true },
    { id: 'type', label: 'What kind of job?', pick: ['Full time', 'Part time', 'Contract', 'Temp', 'Internship'], many: true },
    { id: 'hours', label: 'Days or hours that work, or that never work', rows: 2 },
  ] },
  { title: 'Pay and limits', items: [
    { id: 'pay', label: 'Lowest pay you would take, and the pay you want', hint: 'For example: at least $22 an hour, hoping for $27.', rows: 2 },
    { id: 'must', label: 'What must the job have?', hint: 'Health insurance, a set schedule, room to grow.', rows: 2 },
    { id: 'dealbreakers', label: 'What rules a job out?', hint: 'Nights, heavy lifting, commission-only pay, a certain employer.', rows: 2 },
    { id: 'companies', label: 'Companies you love or want to avoid', rows: 2 },
    { id: 'start', label: 'When could you start, and how many applications a week feels doable?', rows: 2 },
    { id: 'more', label: 'Anything else that would help?', rows: 3 },
  ] },
];
