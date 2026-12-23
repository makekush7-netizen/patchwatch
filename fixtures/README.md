# Owned sample applications

These fixtures contain intentional defects. Run them only in this local demo.

| App | Expected findings |
| --- | --- |
| demo | Dynamic evaluation |
| inventory-app | Dynamic evaluation, incorrect subtotal test, nested loop |
| fulfillment-app | TypeScript return type error and failing fallback test |

The legacy evaluation function is for static analysis only. Do not call it with
untrusted input. The sample tests are expected to fail until the planted bugs
are fixed.
