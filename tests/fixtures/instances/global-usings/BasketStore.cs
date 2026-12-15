namespace Shop;

public class BasketStore
{
    private readonly IConnectionMultiplexer _redis = ConnectionMultiplexer.Connect("localhost");
}
