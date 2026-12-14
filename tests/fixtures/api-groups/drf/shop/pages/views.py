from django.views.generic import TemplateView


class AboutView(TemplateView):
    template_name = "about.html"


def contact(request):
    pass
