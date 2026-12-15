from rest_framework import generics
from rest_framework.views import APIView


class OrderListView(generics.ListAPIView):
    pass


class OrderDetailView(generics.RetrieveAPIView):
    pass


class UploadView(APIView):
    pass


class UploadInvoicesView(UploadView):
    pass


class UploadReceiptsView(UploadView):
    pass


class StoreProductView(generics.RetrieveAPIView):
    pass
