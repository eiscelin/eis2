-- Middle name, saved with the first profile picture or video and editable in
-- My Profile > Personal Information
-- Run this in your Supabase SQL Editor (Dashboard > SQL Editor > New query)

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS middle_name TEXT;

-- The first picture or video a member sends carries the identity an admin
-- approves against; later submissions leave those columns as they are
DROP FUNCTION IF EXISTS public.submit_profile_media(BIGINT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.submit_profile_media(BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.submit_profile_media(
  p_user_id BIGINT,
  p_kind TEXT,
  p_url TEXT,
  p_first_name TEXT DEFAULT NULL,
  p_middle_name TEXT DEFAULT NULL,
  p_last_name TEXT DEFAULT NULL,
  p_mobile TEXT DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_approval BOOLEAN;
BEGIN
  IF p_kind NOT IN ('avatar', 'cover') THEN
    RAISE EXCEPTION 'Unknown media kind';
  END IF;

  IF p_first_name IS NOT NULL OR p_middle_name IS NOT NULL
     OR p_last_name IS NOT NULL OR p_mobile IS NOT NULL THEN
    UPDATE public.users
       SET first_name = COALESCE(NULLIF(btrim(COALESCE(p_first_name, '')), ''), first_name),
           middle_name = COALESCE(NULLIF(btrim(COALESCE(p_middle_name, '')), ''), middle_name),
           last_name = COALESCE(NULLIF(btrim(COALESCE(p_last_name, '')), ''), last_name),
           phone = COALESCE(NULLIF(btrim(COALESCE(p_mobile, '')), ''), phone)
     WHERE id = p_user_id;
  END IF;

  -- A cover is the member's own banner: it always applies immediately
  IF p_kind = 'cover' THEN
    UPDATE public.users
       SET cover_url = p_url, cover_pending_url = NULL, cover_review_status = 'approved'
     WHERE id = p_user_id;
    RETURN;
  END IF;

  SELECT COALESCE((SELECT value FROM public.app_settings WHERE key = 'require_media_approval'), 'true') = 'true'
    INTO v_approval;

  IF v_approval THEN
    UPDATE public.users
       SET avatar_pending_url = p_url, avatar_review_status = 'pending'
     WHERE id = p_user_id;
  ELSE
    UPDATE public.users
       SET avatar_url = p_url, avatar_pending_url = NULL, avatar_review_status = 'approved'
     WHERE id = p_user_id;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_profile_media(BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- First, middle and last name saved from My Profile > Personal Information
DROP FUNCTION IF EXISTS public.set_profile_names(BIGINT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.set_profile_names(
  p_user_id BIGINT,
  p_first_name TEXT,
  p_middle_name TEXT,
  p_last_name TEXT
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.users
     SET first_name = NULLIF(btrim(COALESCE(p_first_name, '')), ''),
         middle_name = NULLIF(btrim(COALESCE(p_middle_name, '')), ''),
         last_name = NULLIF(btrim(COALESCE(p_last_name, '')), '')
   WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found';
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_profile_names(BIGINT, TEXT, TEXT, TEXT) TO anon, authenticated;
