from django.urls import path

from shop.api import views

urlpatterns = [
    path("orders/", views.OrderListView.as_view(), name="order-list"),
    path(
        # One order
        "orders/<int:pk>/",
        views.OrderDetailView.as_view(),
        name="order-detail",
    ),
    path("upload/invoices/", views.UploadInvoicesView.as_view()),
    path("upload/receipts/", views.UploadReceiptsView.as_view()),
    path("<str:store>/<str:sku>/", views.StoreProductView.as_view()),
]
