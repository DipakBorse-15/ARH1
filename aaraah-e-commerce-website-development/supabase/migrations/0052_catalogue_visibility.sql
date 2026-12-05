-- 0052: restrict public catalogue visibility through the parent and category.
-- Applied successfully in the live SQL Editor on 2026-12-05 (owner confirmed).
-- Retains is_admin() access; does not change product, stock or order data.
BEGIN;

ALTER POLICY products_public_read
ON public.products
USING (
  public.is_admin()
  OR (
    active = true
    AND (
      category_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.categories c
        WHERE c.id = products.category_id
          AND c.active = true
      )
    )
  )
);

ALTER POLICY variants_public_read
ON public.product_variants
USING (
  public.is_admin()
  OR (
    active = true
    AND EXISTS (
      SELECT 1
      FROM public.products p
      WHERE p.id = product_variants.product_id
        AND p.active = true
        AND (
          p.category_id IS NULL
          OR EXISTS (
            SELECT 1
            FROM public.categories c
            WHERE c.id = p.category_id
              AND c.active = true
          )
        )
    )
  )
);

COMMIT;
