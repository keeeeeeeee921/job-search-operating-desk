# Product overview

Job Search Operating Desk turns messy job links, copied job text, uncertain extraction results, follow-up notes, and rejection emails into one focused personal workflow. It is built for one user: the job seeker.

## Why it exists

Personal job tracking wastes time on repetitive, messy work. This project is a quieter and more practical workspace: it supports imperfect input, keeps the active pool focused, and stays honest when data is incomplete.

## Highlights

- Paste a job link or copied job text
- Handle LinkedIn-style input realistically
- Review incomplete records instead of inventing fields
- Search the current Active working set and keep Rejected records separate
- Track stage and follow-up notes on each application
- Match rejection emails back to Active jobs, one at a time or several at once (separated by a `---` line), ticking which records to archive
- Compare application outcomes by search cycle with a drill-down funnel: every cycle drawn to scale, one click to zoom into the interviewed subset
- Keep one story per search cycle (title, goals, approach, summary image), edited in the app
- Track daily Apply / Connect / Follow counts

## Key workflows

### Capture from a job link

Paste a link and press Enter. The app detects the likely source, attempts extraction, validates required fields, checks for duplicates against both Active and Rejected (so a role that already turned you down shows up before you save it again), and only saves to Active when the record is complete enough.

Several links can go in at once (spaces or one per line). They are read one after another; a link that needs review or looks like a duplicate pauses the queue until it is saved or cancelled, then the next one starts. In the review window the fields keep the order they opened in, and a field filled from URL hints alone can be confirmed with "Looks right" (or all of them at once) instead of being retyped.

### Capture from pasted job text

Paste copied job text and press Enter. This is useful for LinkedIn Easy Apply, recruiter-shared descriptions, and postings where the original link is noisy or not worth storing. The `Link` field may remain empty in this flow.

### Capture from an open job page

Some job sites refuse to be fetched by a server (Workday answers with HTTP 429), so a pasted link yields only what the URL says. The `From open page` tab on the home page gives a bookmark to drag to the bookmarks bar. Clicking it on a posting opens the desk in a new tab and hands over the page's rendered text and address. The text is stored as shown, not summarized. When the page marks its own posting body (structured data or a description element), the saved text is cut to that body, so navigation and footer lines are left out; when that match is not clear-cut, the whole page text is kept. Selecting the posting text first limits the capture to that selection. Click the bookmark after the page has finished loading: what is not rendered yet is not captured. This flow always stops at review, even when every field was read from the page.

### Review uncertain records

If required fields are missing or extraction confidence is low, the app pauses for manual review instead of pretending extraction succeeded. The review dialog has an optional Notes box for application details (date applied, resume file, confirmation email); it is saved to the record's Notes, never into the job description.

### Manage the working set

Active records are searchable by company or role. Each record keeps its source, search cycle, stage, job description, and follow-up notes together. Rejected applications live in a separate archive. A search on Active or Rejected also says how many matches the other lists hold (older cycles, Rejected or Active) and links to them.

### Fix scraping noise in saved records

`/data-fixes` (a maintenance page, not in the main navigation) scans every record for noise the extractors now remove on the way in: Workday header text in the location ("remote type Hybrid locations … time type Full time"), LinkedIn chrome in the company ("Share Show more options", "Company logo for, …"), a careers-page title read as the company ("Data Analyst in … | FedEx Careers"). Each suggested fix shows the old and new value; nothing is written until the ticked rows are applied, and the new value is planned again on the server from what is stored. Values that look wrong but cannot be fixed by rule (a company that reads like a job title, a one-word role) are listed for a manual look.

### One company, several spellings

The duplicate check, search and Email Match treat spellings of the same employer as one company: legal suffixes and punctuation are ignored ("Ross Stores, Inc." = "Ross Stores"), and a short alias list in `lib/company-identity.ts` joins the rest ("Walmart" = "Wal-Mart Transportation", "JPMorganChase" = "JPMorgan Chase"). A search for exactly a company name with aliases ("walmart") finds every spelling; stored values are not rewritten.

### Check a company before applying

`GET /api/records/search?q=<company or role>` answers with every matching record across Active (all cycles) and Rejected, plus a count per list. Repeat `q` to check up to 60 companies in one request; `limit` caps the records per list (default 10, at most 50). It is read-only and sits behind the same access-token cookie as the pages, so call it from a signed-in tab, for example `await fetch("/api/records/search?q=Amazon&q=Target").then((r) => r.json())`.

### Record where an application came from

Each Active record's detail page has an `Application details` card: where the posting was found (Jobright, company site, LinkedIn, referral, other), the tailored resume file that was sent (empty means the generic resume) and the posting's real publish date from the employer's site. Links on jobright.ai or linkedin.com set the channel at save time; everything else starts as not recorded. The Search Log shows, per cycle, applied and Screening+ counts grouped by these three, plus days from posting to applying. The groups show what did better together, not what caused it.

### Update from a rejection email

Paste rejection email text or a `job title + company` query to find the most likely Active records and move the correct one into Rejected.

### Record a search cycle

A search cycle is one job search with a start date and, once it is over, an end date. Cycles are rows in the database (`search_cycles`), not code: every saved record belongs to the cycle whose start date is the latest one on or before the day the record was saved (America/New_York calendar day; anything older than the first cycle counts in the first cycle), and the cycle with the latest start date is the current working set that Active shows by default.

The Search Log shows one funnel per search cycle (Applied → Screening / OA → Round 1 → Round 2+ → Offer, with Rejected and No Response beside it). Each funnel is drawn to scale by default; clicking the Screening / OA node or the Interviewed button rescales the same chart to the people who reached an interview.

Below the funnels, each cycle has a saved story: title, main goals, approach note and an optional summary image. The story is edited in place with the **Edit** button (visible with the access token; disabled in the public demo). A cycle without a story shows an empty state until one is written. The "Companies I interviewed with" list is not typed in: it is computed from the cycle's records, one line per company whose furthest stage went past No Response / Rejected, with that stage next to the name.

**Start a new search cycle** opens the next cycle with a label and a start date (after the previous cycle started, no later than today). From that day on, newly saved records belong to the new cycle, Active shows it by default, and the previous cycle is closed the day before.

## Design principles

- The interface should never look more certain than the underlying data
- Extraction stays conservative and may route to manual review
- LinkedIn-style sources are handled realistically, not as fake scraping
- Search Log analytics and the interviewed-companies list come from saved records; only the story text is written by hand

## Daily goals

`Apply` resets on `America/New_York` midnight boundaries. New Active records automatically increment `Apply`, while `Connect` and `Follow` are updated manually.
