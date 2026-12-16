# PrimeCabs demo accounts

For testing the whole flow on the demo servers. Everything here is test data: no real SMS is sent and no real money moves.

- **Phone sign-in:** type the number and tap Send code. The 6-digit code appears on the screen ("Development mode"), so no SMS is needed.
- **Payments:** a "Test payment" window opens instead of Razorpay. Tap Pay to complete it; no money moves.
- **Password sign-in:** every email account below uses the same demo password, which is sent separately.
- The first page load can take up to a minute while the free server wakes up.

## Customer app: https://primecabs-customer.onrender.com

| Account | Sign in with | What to try |
|---|---|---|
| Customer (Anita Sharma) | phone 90000 00003 | Search Nagpur ↔ Seoni / Chhindwara, book seats, book a whole car or a rental, pay, see the trip and its start code |
| New customer | any other 10-digit mobile number | Sign up from scratch |

## Driver app: https://primecabs-driver.onrender.com

| Account | Sign in with | What to try |
|---|---|---|
| Own-car driver, approved (Ramesh Kumar, Ertiga) | phone 90000 00001 | Publish a ride, accept trip requests, start and end trips with the customer's code, earnings |
| Own-car driver, waiting for approval (Sunil Tiwari) | phone 90000 00002 | What a driver sees before admin approval |
| More approved drivers | phones 90000 00011 to 90000 00015 | Swift, Honda City, Innova Crysta, Ertiga, Tempo Traveller |
| Spoke partner driver, may publish (Mahesh Verma, Seoni Travels) | tap **Spoke partner driver**, phone 90000 00021 | Fleet mode: publish at the owner's fare, no money shown |
| Spoke partner driver, owner publishes (Sanjay Bisen, Seoni Travels) | tap **Spoke partner driver**, phone 90000 00022 | Fleet mode without publishing |
| New driver | any unused mobile number | Driver sign-up and document upload |

## Spoke partner site: https://primecabs-partner.onrender.com

| Account | Sign in with | What to try |
|---|---|---|
| Seoni Travels (fleet owner, approved, PrimeCabs keeps 15%) | email `partner@primecabs.local` + demo password, or phone 90000 00020 | Drivers and the "Can publish rides" switch, cars, fares, publish rides, book for a walk-in customer, earnings |
| New fleet owner | Create account with any unused mobile number | Partner sign-up; then approve it from the admin portal |

## Admin portal: https://primecabs-admin.onrender.com

| Role | Email | What they can do |
|---|---|---|
| Super admin | `demo-admin@primecabs.local` | Everything, including settings, fares and staff |
| Location admin | `location@primecabs.local` | Approve drivers, cars, rides and spoke partners in Nagpur, Seoni and Chhindwara |
| Support | `support@primecabs.local` | Look up drivers, rides, bookings and partners; cancel bookings for customers |
| Accountant | `accounts@primecabs.local` | Payments, refunds, and recording payouts to spoke partners |

All four use the demo password.

## A full flow to try

1. **Admin (location):** approve Sunil's pending driver application (90000 00002).
2. **Driver (Ramesh, 90000 00001):** publish a ride Nagpur → Seoni.
3. **Customer (90000 00003):** find that ride, book a seat and pay.
4. **Driver:** start the trip with the customer's code, then end it.
5. **Accountant:** find the payment under Payments.
6. **Partner site (Seoni Travels):** book a seat for a walk-in customer, then see the 15% split under Earnings.
7. **Partner site → Drivers:** switch "Can publish rides" on for Sanjay; in the driver app (90000 00022) the Publish button appears.
