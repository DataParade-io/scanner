from django.urls import include, path

urlpatterns = [
    path("orders/", include("shop.orders.urls")),
    path("carts/", include("shop.carts.urls")),
]
