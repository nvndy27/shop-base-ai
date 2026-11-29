-- LOCAL TEST ONLY: expands the 135-row source fixture to exactly 7,803 priced rows.
-- Never apply source fixtures to hosted Supabase.
insert into catalog_import.products(dataset_key,source_id,title,category,category_name_vi,
  description,features,source_categories,image_urls,price_usd,store_name)
select 'amazon-2023-0dac845f97a1','C'||lpad(n::text,9,'0'),'Sản phẩm mở rộng local '||n,
  (array['All_Beauty','Electronics','Cell_Phones_and_Accessories','Home_and_Kitchen','Grocery_and_Gourmet_Food'])[(n-1)%5+1],
  'Nhóm thử','Mô tả fixture local','[]','[]','["https://example.invalid/product.jpg"]',1.01,'Fixture local'
from generate_series(1,7673) n;
