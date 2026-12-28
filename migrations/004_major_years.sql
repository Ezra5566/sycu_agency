-- Majors can last a half year (4.5-year undergraduate options in the brochure).
ALTER TABLE majors ALTER COLUMN years TYPE numeric(4,1) USING years::numeric;
