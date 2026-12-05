/** Rules for reconciling the desktop ledger with the cloud ledger. */

// The desktop (SQLite migrations) and the cloud (SQL migrations) seed the same
// built-in accounts with slightly different wording. These pairs are the same
// account, so a difference between them is not a user edit and not a conflict.
export const SEED_ACCOUNT_NAMES:Record<string,string[]>={
 "1020":["M-Pesa / mobile money (KES)","Mobile money (KES)"],
 "1100":["Accounts receivable (clients, USD)","Accounts receivable"],
 "2000":["Accounts payable (suppliers)","Accounts payable"],
 "2250":["Affordable housing levy payable","Housing levy payable"],
 "2260":["NITA levy payable","NITA payable"],
 "2270":["Withholding tax payable"],
 "2400":["Sales tax payable","Legacy invoice uplift clearing"],
 "3000":["Owner's capital","Owner capital"],
 "3100":["Owner's drawings","Owner drawings"],
 "6900":["Bad debts (invoice write-offs)","Bad debts"],
 "7000":["Foreign exchange gain/(loss)","Foreign exchange gain or loss"],
};
// 2270 is KES-only on the desktop and any-currency in the cloud.
const SEED_CURRENCY_VARIANTS:Record<string,(string|null)[]>={"2270":["KES",null]};

export type AccountValue={code:string;name:string;account_type:string;currency:string|null;is_cash:boolean;is_system:boolean;active:boolean};

export function isSameSeedAccount(local:AccountValue,remote:AccountValue):boolean{
 const names=SEED_ACCOUNT_NAMES[local.code];
 if(!names||local.code!==remote.code)return false;
 if(!names.includes(local.name)||!names.includes(remote.name))return false;
 const variants=SEED_CURRENCY_VARIANTS[local.code];
 const currencyMatches=local.currency===remote.currency||(!!variants&&variants.includes(local.currency)&&variants.includes(remote.currency));
 return currencyMatches&&local.account_type===remote.account_type&&local.is_cash===remote.is_cash&&local.is_system===remote.is_system&&local.active===remote.active;
}

// Journals the database posts by itself for a finance document or payroll run.
const SERVER_FINANCE_JOURNAL=/^(FIN-(INV|PAY|CRN|REF|EXP)-|PAY-\d{4}-\d{2}$)/;
export const FINANCE_DOCUMENT_ENTITIES=["invoice","payment","credit_note","refund","expense","payroll_run"] as const;
export const isServerFinanceJournal=(journalNumber:string)=>SERVER_FINANCE_JOURNAL.test(journalNumber);
