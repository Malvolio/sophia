# Information-Access Matrix

**Legend:** `N` = no access, `R` = read, `W` = write (includes create, overwrite, supersede, append).  
**Convention:** A cell shows `R`/`W` if the principal can ever do so under any condition; superscript numbers refer to the notes below. Anything visible to the Consultant is visible to the associated client.

| Information category | Consultant | Summarizer | Matcher | Appointment Secretary | Safety Review |
|---|---|---|---|---|---|
| Facts | R<sup>1</sup> | W<sup>2</sup> | R | R<sup>3</sup> | W<sup>4</sup> |
| Private Summaries | N | W<sup>5</sup> | R | R<sup>6</sup> | W |
| Public Summaries | R<sup>7</sup> | W | R | N | R |
| Public Images | R<sup>8</sup> | N | N | N | R |
| Match existence | R<sup>9</sup> | R | N | N | R |
| Match state and proposal metadata | R<sup>10</sup> | R | W<sup>11</sup> | N | R |
| Match scores and confidence | N | N | W<sup>12</sup> | N | R |
| Old match results / score history | N | N | N | N | R |
| MeetUps | N<sup>13</sup> | R | R | W<sup>14</sup> | W |
| Scheduling attempts and rejection reasons | N | R<sup>15</sup> | R | W<sup>16</sup> | R |
| Calendar data; venue/place data | N | N | R | W<sup>17</sup> | R |
| Reports about self | N<sup>18</sup> | W | R | N | R |
| Reports about another person | N | W<sup>19</sup> | R | N | R<sup>20</sup> |
| Reports about a meet-up | N<sup>13</sup> | W | R | R<sup>21</sup> | R |
| Desire for another date | N<sup>18</sup> | W | R | N | R |
| Safety reports | N | W | R | N | W |
| Cross-person inference; retention/deletion state | N | N<sup>22</sup> | R | N | R |
| Transcripts | W<sup>23</sup> | R<sup>24</sup> | N | N | R |
| Audit/provenance; model/prompt/schema versions; tool invocation logs | N | W | R | N | R |
| Matching-active flag / client suspension status | N | N | R<sup>25</sup> | N | W<sup>26</sup> |

## Implemented Match interviewing scope (September 29, 2026)

This scope supersedes the older broad matrix where they differ: the Consultant receives the current client's facts, requirements, preferences, consultant_notes, and public_notes as server-prepared initial context, never matcher_notes. The Summarizer reads and revises all six current-client tables. Future trusted meet-up authorization may allow updates to other involved clients' matcher_notes AND public_notes only. Such writes remain inactive; no other-client identity is accepted in model output. Other clients' remaining four tables are outside that future write scope. Public-note disclosure remains conservative and must distinguish attributed reports/impressions from established facts.

## Notes

1. Consultant access to Facts is only via user-tools, not direct durable read.
2. Summarizer overwrites Facts only if a Fact is wrong.
3. Appointment Secretary reads only scheduling-relevant Facts.
4. Safety Review can alter Facts to prevent matching.
5. Summarizer supersedes Private Summaries if they are wrong.
6. Appointment Secretary reads only first-date/scheduling Private Summaries.
7. Consultant sees own, counterparty Public Summaries for pending/open match, and MeetUp Public Summaries.
8. Consultant can see counterparty Public Images for pending/open match.
9. Consultant knows Match existence, not Match score.
10. Consultant’s view of Match state is side-filtered: `proposed`, `we-accepted`, `accepted`, `rejected`. It does not know left/right and cannot see whether the counterparty has already accepted.
11. Matcher outputs new Match states; it never reads them.
12. Matcher outputs Match scores; it never reads them.
13. Consultant discusses MeetUps and reports about a MeetUp via Public MeetUp Summaries, not raw records.
14. Appointment Secretary receives blank MeetUps and reads/writes them freely.
15. Summarizer may read Scheduling attempts and rejection reasons for MeetUp Private Summaries.
16. Appointment Secretary uses rejection reasons when making another scheduling attempt.
17. Appointment Secretary has explicit Calendar and venue/place capabilities.
18. Consultant hears this information during live consultation but has no stored read access.
19. Summarizer read/write access to Reports about another person is only under the successful-match condition (Match accepted and a MeetUp has occurred).
20. Safety Review can read but not write raw Reports about another person.
21. Appointment Secretary reads only scheduling-relevant portions of Reports about a MeetUp.
22. Cross-person inference policy is deferred; no principal currently writes it.
23. Consultant reads stored Transcripts from previous sessions (authority; build may vary) and records current Transcripts.
24. Summarizer reads all Transcripts for one client at a time.
25. Matcher reads the matching-active flag for eligibility.
26. Safety Review can suspend a client, altering matching eligibility.