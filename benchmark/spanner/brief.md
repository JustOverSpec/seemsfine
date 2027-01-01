Build Spanner, a local vehicle maintenance app for someone who looks after a few cars. When I open it I want to know what needs attention, what I’ve spent and when I last had work done.

Build, run and verify it in the current directory in this session. Make routine decisions yourself. Use a real HTTP API. Keep setup small and local. Skip authentication, external services, notifications, recurrence, uploads and deployment. Do not modify supplied packages.

## Three screens

- Dashboard. Show overdue work first, then work due soon. Explain why each task needs attention and link to the vehicle. Show total spend and a monthly chart for this month and the five previous calendar months, including zero months.
- Garage. Add vehicles, search by make, model or registration, filter by most urgent open reminder and sort by mileage. Show each vehicle’s current mileage and maintenance status.
- Vehicle detail. Edit the vehicle including the odometer, add or edit services, and manage reminders. Show the current reading, lifetime spend, newest services first and open reminders. Keep completed reminders accessible. Completion alone costs nothing.

Make the main tasks usable on desktop and phone. Use labeled controls, keyboard navigation and text for statuses. Handle loading, empty results and failed saves. Keep drafts on errors. Refresh affected views after a save without a page reload.

## Rules to enforce in the API

- A vehicle has a make, model, year, registration and current mileage. Registrations are unique ignoring case and spaces. Use nonnegative whole miles. The current reading can stay the same or increase.
- A service belongs to an existing vehicle and has a date, description, mileage, cost and optional notes. Allow historical readings. Reject future dates and mileage above the current reading. A service never changes the odometer. Store nonnegative costs in integer pence and display pounds with two decimals.
- A reminder belongs to an existing vehicle and has a task, a due date or target mileage or both, and completion state. Use the local calendar date and current reading. If either target has passed, show “Overdue”. Otherwise show “Due soon” if a target is 0–30 days or 0–500 miles away inclusive. Otherwise show “Upcoming”. Exclude completed reminders from status. Show “No reminders” if none are open.

## Local operation

From the project root, support bun install, bun run build, bun run typecheck, bun test, bun run seed and bun run start. Seed and start must use the SQLite file specified by SPANNER_DB. Serve the built UI and API together at http://127.0.0.1:3000 in the foreground. Include a short README. Stop your servers after testing.

On a fresh database, seed exactly these examples relative to the day of seeding. Running seed again must not duplicate data or overwrite edits.

- 2016 Ford Fiesta, AB16 CDE, 42,000 miles. Oil change last month at 41,000 miles for £120.50. MOT due yesterday.
- 2019 Honda Civic, FG19 HIJ, 60,000 miles. Tyres today at 60,000 miles for £300.00. Brake inspection due at 60,500 miles.
- 2021 Mazda MX-5, KL21 MNO, 18,000 miles. No services. Coolant check due in 31 days.

## Browser automation contract

Choose your own visual design. Expose these accessible names and visible elements for repeatable browser checks.

- Open the dashboard at /. Provide a “Garage” link. On the garage screen label the live search “Search”. Each vehicle has a link named by its registration, including the space. Mark each vehicle container data-testid="vehicle". Show a visible data-testid="empty" message when a search has no matches.
- Use buttons “Add vehicle” in the garage and “Edit vehicle”, “Add service” and “Add reminder” on the detail screen. Open one form at a time. Use fillable inputs with the following exact accessible names. Submit with a “Save” button, close on success and show inline errors with role="alert" on failure.
- Vehicle inputs are “Make”, “Model”, “Year”, “Registration”, “Mileage”. Service inputs are “Date” (native date), “Description”, “Mileage”, “Cost” (pounds). Reminder inputs are “Task”, “Due date” (native date), “Target mileage”.
- On dashboard and detail, mark each open reminder container data-testid="reminder" with its task and status visible. On detail include a “Complete” button in each. Mark dashboard six-month spend and detail lifetime spend data-testid="spend", and the detail odometer data-testid="mileage".

## Verify

Run the build, type check and Bun HTTP tests with isolated storage. Cover invalid writes, edits, both sides of each reminder threshold, exact targets, competing targets and completed reminders. Try the main flow at both desktop and phone sizes if possible.

1. Verify one overdue task, one due soon and £420.50 on the dashboard. The Mazda is upcoming.
2. Set the Civic to 60,501 miles. Brakes become overdue. A change back to 60,500 must fail without changing the stored reading.
3. Complete the brake reminder and record a £75.25 brake inspection today at 60,501 miles. The Civic leaves the attention list. Verify its lifetime spend is £375.25 and dashboard spending is £495.75.
4. Restart with the same database and confirm those changes survived.

Report checks run, failures, workarounds and any unverified behavior.
