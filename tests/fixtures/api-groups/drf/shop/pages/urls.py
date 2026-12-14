from django.urls import path

from . import views

urlpatterns = [
    path("about/", views.AboutView.as_view()),
    path("contact/", views.contact),
]
