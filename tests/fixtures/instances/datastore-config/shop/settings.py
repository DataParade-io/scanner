import os

import dj_database_url

DEBUG = False

DATABASES = {
    "default": dj_database_url.config(default="postgres://localhost/shop")
}

if os.environ.get("MEMCACHE_SERVERS"):
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.memcached.PyMemcacheCache"}}
else:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
