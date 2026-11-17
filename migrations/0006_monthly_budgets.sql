CREATE TABLE monthly_budgets (
  profile_id TEXT NOT NULL REFERENCES profiles(id),
  month TEXT NOT NULL CHECK(month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND substr(month, 6, 2) BETWEEN '01' AND '12'),
  amount INTEGER NOT NULL CHECK(typeof(amount) = 'integer' AND amount > 0 AND amount <= 9007199254740991),
  PRIMARY KEY (profile_id, month)
);
