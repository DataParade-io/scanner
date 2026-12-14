using Microsoft.AspNetCore.Builder;

public static class OrdersApi
{
    public static void MapOrdersApi(this WebApplication app)
    {
        var api = app.MapGroup("api/orders");
        api.MapGet("/", () => Results.Ok());
        api.MapPost("/", () => Results.Ok());
    }
}
