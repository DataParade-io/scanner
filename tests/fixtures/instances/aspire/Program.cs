var builder = WebApplication.CreateBuilder(args);

builder.AddNpgsqlDbContext<CatalogContext>("catalogdb");
builder.AddNpgsqlDbContext<IdentityContext>("identitydb");
builder.AddRedisClient("redis");

var app = builder.Build();
app.Run();
