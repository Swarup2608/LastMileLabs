# Spendline — Expense Pre-Approval & Bill Tracking (SAMPLE SPEC)

> This is a sample input so you can try FORGE immediately.
> Replace this file with your own MD spec, or drop a database (.sqlite / .sql / .csv) into this `input/` folder.

## Problem
Employees spend money on work purchases and then wait weeks for reimbursement, because finance only learns about the expense after the fact and receipts are often missing or unclear. Managers have no view of what their team has committed to spend.

## Goal
Let employees get approval **before** they spend, attach the bill afterwards, and let finance verify and reimburse quickly.

## Users
- **Employee** — raises a pre-approval request, uploads the bill after purchase, tracks status.
- **Manager** — approves or rejects requests from their team, sees team spend against budget.
- **Finance** — verifies bills against the approved amount, marks reimbursed, exports reports.
- **Admin** — manages users, departments, categories and spending limits.

## Core flows
1. Employee creates a request: title, category, estimated amount, vendor, reason, needed-by date.
2. Manager gets notified and approves/rejects with a comment. Requests above ₹25,000 also need Finance approval.
3. After purchase, the employee uploads the bill (image/PDF). The system gives each bill a unique Bill ID.
4. AI reads the receipt (amount, date, vendor, GST number) and flags mismatches against the approved request.
5. Finance reviews flagged and clean bills, marks them reimbursed, and adds the payout reference.
6. Dashboards: employee (my requests), manager (team spend vs budget), finance (pending verification, monthly totals by category/department).

## Rules
- A bill cannot be uploaded for a rejected or expired request.
- An approval expires 30 days after being granted if no bill is uploaded.
- If the bill amount exceeds the approved amount by more than 10%, it needs re-approval.
- Duplicate bill detection (same vendor + amount + date).

## Stack
Frontend: React + TypeScript. Backend: NestJS. Database: PostgreSQL.
(Auth, file storage and AI/OCR provider are not decided yet.)

## Nice to have
- Email + Slack notifications
- CSV/Excel export for finance
- Mobile-friendly bill upload with camera
