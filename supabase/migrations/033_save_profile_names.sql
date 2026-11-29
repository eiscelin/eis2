-- First and last name saved from My Profile > Personal Information
-- Run this in your Supabase SQL Editor (Dashboard > SQL Editor > New query)

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS first_name TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS last_name TEXT;

-- A member — or an admin editing that member from Admin > My Profile — saves
-- the names collected when the first picture or video was sent
DROP FUNCTION IF EXISTS public.set_profile_names(BIGINT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.set_profile_names(
  p_user_id BIGINT,
  p_first_name TEXT,
  p_last_name TEXT
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.users
     SET first_name = NULLIF(btrim(COALESCE(p_first_name, '')), ''),
         last_name = NULLIF(btrim(COALESCE(p_last_name, '')), '')
   WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found';
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_profile_names(BIGINT, TEXT, TEXT) TO anon, authenticated;
