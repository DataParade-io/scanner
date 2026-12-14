from allauth.socialaccount.adapter import DefaultSocialAccountAdapter
from rest_framework.authentication import BaseAuthentication
from django.contrib.auth.backends import ModelBackend


class ShopSocialAdapter(DefaultSocialAccountAdapter):
    def pre_social_login(self, request, sociallogin):
        pass


class EmailBackend(ModelBackend):
    def authenticate(self, request, username=None, password=None, **kwargs):
        return None


class Helper(object):
    pass


class TokenAuthentication(BaseAuthentication):
    def authenticate(self, request):
        auth_header = request.headers.get("Authorization")
        if not auth_header or not auth_header.startswith("Bearer "):
            return None
        return None
