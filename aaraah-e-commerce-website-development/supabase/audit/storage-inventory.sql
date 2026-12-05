-- Read-only storage inventory. Returns bucket-level totals only, never object names or customer records.
-- "unmatched" is a candidate for manual review, NOT permission to delete.
-- Historical order image references are intentionally included.
WITH known_buckets(bucket_id) AS (
  VALUES ('product-images'), ('category-images'), ('collection-images'), ('hero-images'), ('site-images')
), image_urls(url) AS (
  SELECT url FROM public.product_images
  UNION ALL SELECT thumb_url FROM public.product_images
  UNION ALL SELECT image FROM public.categories
  UNION ALL SELECT image FROM public.collections
  UNION ALL SELECT mobile_image FROM public.collections
  UNION ALL SELECT image FROM public.category_collections
  UNION ALL SELECT mobile_image FROM public.category_collections
  UNION ALL SELECT image FROM public.hero_slides
  UNION ALL SELECT mobile_image FROM public.hero_slides
  UNION ALL SELECT logo_url FROM public.site_settings
  UNION ALL SELECT og_image_url FROM public.site_settings
  UNION ALL SELECT image_url FROM public.order_items
), paths AS (
  SELECT regexp_replace(split_part(split_part(url,'?',1),'#',1),
    '^https?://[^/]+/storage/v1/object/public/', '') AS path
  FROM image_urls
  WHERE url ~ '^https?://[^/]+/storage/v1/object/public/'
  UNION
  SELECT regexp_replace(split_part(split_part(url,'?',1),'#',1),'^/img/','')
  FROM image_urls WHERE url LIKE '/img/%'
  UNION SELECT 'product-images/' || storage_path FROM public.product_images
  UNION SELECT 'product-images/' || thumb_path FROM public.product_images WHERE thumb_path IS NOT NULL
), classified AS (
  SELECT o.bucket_id, o.created_at,
         CASE WHEN p.path IS NOT NULL THEN true ELSE false END AS matched,
         CASE WHEN (o.metadata->>'size') ~ '^[0-9]{1,18}$'
              THEN (o.metadata->>'size')::numeric ELSE NULL END AS bytes
  FROM storage.objects o
  JOIN known_buckets b ON b.bucket_id=o.bucket_id
  LEFT JOIN paths p ON p.path=o.bucket_id || '/' || o.name
)
SELECT b.bucket_id,
  count(c.bucket_id) AS objects,
  coalesce(sum(c.bytes),0) AS known_bytes,
  count(*) FILTER (WHERE c.bucket_id IS NOT NULL AND c.bytes IS NULL) AS unknown_size,
  count(*) FILTER (WHERE c.matched) AS matched_references,
  count(*) FILTER (WHERE c.matched=false) AS unmatched_references,
  count(*) FILTER (WHERE c.matched=false AND c.created_at < now()-interval '30 days') AS unmatched_older_than_30_days,
  coalesce(sum(c.bytes) FILTER (WHERE c.matched=false),0) AS unmatched_known_bytes
FROM known_buckets b
LEFT JOIN classified c ON c.bucket_id=b.bucket_id
GROUP BY b.bucket_id ORDER BY b.bucket_id;
