-- Views on posted videos: one row for every finished view of a posted video.
-- A profile shows the total across that member's videos.
-- Run this in your Supabase SQL Editor (Dashboard > SQL Editor > New query)

CREATE TABLE IF NOT EXISTS public.post_views (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id BIGINT NOT NULL,
  viewer_id BIGINT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.post_views ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "post_views_select" ON public.post_views;
CREATE POLICY "post_views_select" ON public.post_views FOR SELECT USING (true);
DROP POLICY IF EXISTS "post_views_insert" ON public.post_views;
CREATE POLICY "post_views_insert" ON public.post_views FOR INSERT WITH CHECK (true);

CREATE INDEX IF NOT EXISTS idx_post_views_post ON public.post_views(post_id);
